"use strict";

const SAMPLE_RATE = 44100;
const MAX_NOTES = 256;
const MAX_NOTE_BEATS = 8;
const MAX_PLAY_SECONDS = 180;
const MAX_REPEATS = 50;
const PAUSE_SYMBOL = "REST";
const STORAGE_KEY = "sarega-web-exercises";

const SWARAS = {
  S: "Sa",
  r: "Re (komal)",
  R: "Re",
  g: "Ga (komal)",
  G: "Ga",
  M: "Ma",
  m: "Ma (tivra)",
  P: "Pa",
  d: "Dha (komal)",
  D: "Dha",
  n: "Ni (komal)",
  N: "Ni",
};

const SWARA_ALIASES = {
  s: "S",
  Sa: "S",
  sa: "S",
  Re: "R",
  re: "R",
  Ga: "G",
  ga: "G",
  Ma: "M",
  ma: "M",
  Pa: "P",
  pa: "P",
  Dha: "D",
  dha: "D",
  Ni: "N",
  ni: "N",
};

const NOTE_SAMPLE_FILES = {
  "S:0": "sa.wav",
  "R:0": "Re.wav",
  "G:0": "Ga.wav",
  "M:0": "Ma.wav",
  "P:0": "Pa.wav",
  "D:0": "Dha.wav",
  "N:0": "Ni.wav",
  "M:-1": "Ma0.wav",
  "P:-1": "Pa0.wav",
  "D:-1": "Dha0.wav",
  "N:-1": "Ni0.wav",
  "S:1": "Sa_1.wav",
  "R:1": "Re1.wav",
  "G:1": "Ga1.wav",
  "M:1": "Ma1.wav",
  "P:1": "Pa1.wav",
};

const PRESET_FILES = [
  ...Array.from({ length: 11 }, (_, index) =>
    `./exercise_presets/alankar/alankar-${String(index + 1).padStart(2, "0")}.json`
  ),
  "./exercise_presets/palte/palte-lower-notes-01.json",
];

const elements = {
  practiceTab: document.querySelector("#practice-tab"),
  libraryTab: document.querySelector("#library-tab"),
  practicePanel: document.querySelector("#practice-panel"),
  libraryPanel: document.querySelector("#library-panel"),
  practiceExercise: document.querySelector("#practice-exercise"),
  activeTitle: document.querySelector("#active-title"),
  sequencePreview: document.querySelector("#sequence-preview"),
  playbackStatus: document.querySelector("#playback-status"),
  noteRows: document.querySelector("#note-rows"),
  stretchNote: document.querySelector("#stretch-note"),
  shortenNote: document.querySelector("#shorten-note"),
  tempo: document.querySelector("#tempo"),
  direction: document.querySelector("#direction"),
  repeatCount: document.querySelector("#repeat-count"),
  loopPlayback: document.querySelector("#loop-playback"),
  play: document.querySelector("#play"),
  stop: document.querySelector("#stop"),
  practiceMessage: document.querySelector("#practice-message"),
  exerciseSearch: document.querySelector("#exercise-search"),
  exerciseList: document.querySelector("#exercise-list"),
  exerciseTitle: document.querySelector("#exercise-title"),
  notationEditor: document.querySelector("#notation-editor"),
  insertPause: document.querySelector("#insert-pause"),
  saveExercise: document.querySelector("#save-exercise"),
  newExercise: document.querySelector("#new-exercise"),
  deleteExercise: document.querySelector("#delete-exercise"),
  libraryMessage: document.querySelector("#library-message"),
};

let presetExercises = [];
let personalExercises = [];
let currentExercise = null;
let currentNotes = [];
let selectedNoteIndex = null;
let editingKey = null;
let audioContext = null;
let activeSource = null;
let sampleCache = new Map();
let activePlayback = false;
let preparingPlayback = false;
let playbackGeneration = 0;
let flashTimer = null;

function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("is-error", isError);
}

function exerciseKey(exercise) {
  return exercise.builtin
    ? `builtin:${exercise.section}:${exercise.title}`
    : `personal:${exercise.id}`;
}

function allExercises() {
  return [...presetExercises, ...personalExercises].sort((first, second) => {
    const sectionOrder = (first.section || "Personal").localeCompare(second.section || "Personal");
    return sectionOrder || first.title.localeCompare(second.title);
  });
}

function getExercise(key) {
  return allExercises().find((exercise) => exercise.key === key) || null;
}

function addGroupedOptions(select, exercises, selectedKey, emptyLabel = null) {
  select.replaceChildren();
  if (emptyLabel) {
    const emptyOption = document.createElement("option");
    emptyOption.value = "";
    emptyOption.textContent = emptyLabel;
    select.append(emptyOption);
  }

  const groups = new Map();
  for (const exercise of exercises) {
    const section = exercise.section || "Personal";
    if (!groups.has(section)) {
      const group = document.createElement("optgroup");
      group.label = section;
      groups.set(section, group);
      select.append(group);
    }

    const option = document.createElement("option");
    option.value = exercise.key;
    option.textContent = exercise.builtin
      ? `${exercise.title} [built-in]`
      : exercise.title;
    groups.get(section).append(option);
  }

  if (selectedKey && exercises.some((exercise) => exercise.key === selectedKey)) {
    select.value = selectedKey;
  } else if (emptyLabel) {
    select.value = "";
  }
}

function expandRepeatGroups(notation) {
  const expanded = notation.replace(/\(([^()]*)\)[xX](\d+)/g, (group, phrase, countText) => {
    const count = Number(countText);
    if (!Number.isInteger(count) || count < 1 || count > MAX_REPEATS) {
      throw new Error(`Notation groups can repeat from 1 to ${MAX_REPEATS} times.`);
    }
    if (!phrase.trim()) {
      throw new Error("A repeated notation group cannot be empty.");
    }
    return Array(count).fill(phrase.trim()).join(" ");
  });

  if (/[()]/.test(expanded)) {
    throw new Error("Invalid repeat group. Use a form such as (S R G)x6.");
  }
  return expanded;
}

function parseNotation(notation) {
  const tokens = expandRepeatGroups(notation.replaceAll(",", " "))
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) {
    throw new Error("Enter at least one swara.");
  }
  if (tokens.length > MAX_NOTES) {
    throw new Error(`An exercise can contain no more than ${MAX_NOTES} notes.`);
  }

  return tokens.map((token) => {
    const match = token.match(/^(.+?)(?::(\d+(?:\.\d+)?))?$/);
    if (!match) {
      throw new Error(`Invalid notation token: ${token}`);
    }

    let [, noteText, beatsText] = match;
    let octaveShift = 0;
    if (noteText.toLowerCase() === "sa_1") {
      octaveShift = 1;
      noteText = "S";
    } else if (/[+'1]$/.test(noteText)) {
      octaveShift = 1;
      noteText = noteText.slice(0, -1);
    } else if (/[-0]$/.test(noteText)) {
      octaveShift = -1;
      noteText = noteText.slice(0, -1);
    }

    const beats = beatsText ? Number(beatsText) : 1;
    if (!Number.isFinite(beats) || beats < 0.25 || beats > MAX_NOTE_BEATS) {
      throw new Error(`Note duration must be from 0.25 to ${MAX_NOTE_BEATS} beats.`);
    }

    if (["pause", "rest"].includes(noteText.toLowerCase())) {
      if (octaveShift) {
        throw new Error("A pause cannot have an octave marker.");
      }
      return { symbol: PAUSE_SYMBOL, octaveShift: 0, beats, isPause: true };
    }

    const symbol = SWARA_ALIASES[noteText] || noteText;
    if (!Object.hasOwn(SWARAS, symbol)) {
      throw new Error(
        `Unknown swara '${noteText}'. Use S r R g G M m P d D n N, names such as Sa, or Pause.`
      );
    }
    return { symbol, octaveShift, beats, isPause: false };
  });
}

function formatNote(note) {
  const beats = note.beats === 1 ? "" : `:${Number(note.beats.toFixed(2))}`;
  if (note.isPause) {
    return `Pause${beats}`;
  }
  const octave = note.octaveShift > 0 ? "1" : note.octaveShift < 0 ? "0" : "";
  return `${note.symbol}${octave}${beats}`;
}

function formatNotes(notes) {
  return notes.map(formatNote).join(" ");
}

function renderSequence(notes, activeIndex = null) {
  const fragment = document.createDocumentFragment();
  notes.forEach((note, index) => {
    const item = document.createElement("span");
    item.className = "sequence-note";
    if (index === activeIndex) {
      item.classList.add("is-active");
    }
    item.textContent = formatNote(note);
    fragment.append(item);
  });
  elements.sequencePreview.replaceChildren(fragment);
}

function renderNoteTable(notes) {
  const fragment = document.createDocumentFragment();
  notes.forEach((note, index) => {
    const row = document.createElement("tr");
    row.dataset.index = String(index);
    if (index === selectedNoteIndex) {
      row.classList.add("is-selected");
    }
    if (note.isPause) {
      row.classList.add("pause-row");
    }

    const notationCell = document.createElement("td");
    notationCell.textContent = formatNote(note);
    const swaraCell = document.createElement("td");
    swaraCell.textContent = note.isPause ? "Pause (silence)" : SWARAS[note.symbol];
    const beatsCell = document.createElement("td");
    beatsCell.textContent = String(note.beats);
    row.append(notationCell, swaraCell, beatsCell);
    fragment.append(row);
  });
  elements.noteRows.replaceChildren(fragment);
}

function setActiveNote(index) {
  for (const row of elements.noteRows.rows) {
    row.classList.toggle("is-active", Number(row.dataset.index) === index);
  }
  renderSequence(currentNotes, index);
}

function renderPracticeExercise(exercise) {
  stopPlayback(false);
  currentExercise = exercise;
  selectedNoteIndex = null;
  currentNotes = parseNotation(exercise.notation);
  elements.activeTitle.textContent = exercise.title;
  showMessage(elements.playbackStatus, "Ready to play");
  renderSequence(currentNotes);
  renderNoteTable(currentNotes);
  showMessage(elements.practiceMessage, "");
  elements.practiceExercise.value = exercise.key;
}

function refreshPracticeOptions(selectedKey = null) {
  const exercises = allExercises();
  addGroupedOptions(elements.practiceExercise, exercises, selectedKey);
}

function renderLibraryList(selectedKey = null) {
  const query = elements.exerciseSearch.value.trim().toLocaleLowerCase();
  const filtered = allExercises().filter((exercise) => {
    const label = `${exercise.section || "Personal"} ${exercise.title}`.toLocaleLowerCase();
    return label.includes(query);
  });
  addGroupedOptions(elements.exerciseList, filtered, selectedKey, "Choose an exercise");
}

function loadLibraryExercise(exercise) {
  editingKey = exercise ? exercise.key : null;
  elements.exerciseTitle.value = exercise ? exercise.title : "";
  elements.notationEditor.value = exercise ? exercise.notation : "";
  elements.deleteExercise.disabled = !exercise || exercise.builtin;
  showMessage(
    elements.libraryMessage,
    exercise
      ? exercise.builtin
        ? "Built-in preset. Saving changes creates your personal copy."
        : "Personal exercise. Changes are saved on this device."
      : "Enter a name and swaras for a new exercise."
  );
}

function readPersonalExercises() {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (!saved) {
      return [];
    }
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed)) {
      throw new Error("Saved exercises are not in the expected list format.");
    }
    return parsed.map((exercise) => {
      if (
        !exercise ||
        typeof exercise.id !== "string" ||
        typeof exercise.title !== "string" ||
        typeof exercise.notation !== "string"
      ) {
        throw new Error("A saved exercise is missing its name or notation.");
      }
      return { ...exercise, section: "Personal", builtin: false, key: `personal:${exercise.id}` };
    });
  } catch (error) {
    showMessage(elements.libraryMessage, `Could not load saved exercises: ${error.message}`, true);
    return [];
  }
}

function persistPersonalExercises() {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(personalExercises.map(({ id, title, notation }) => ({ id, title, notation })))
    );
  } catch (error) {
    throw new Error(`Could not save exercises in this browser: ${error.message}`);
  }
}

function createExerciseId() {
  return globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function saveLibraryExercise() {
  const title = elements.exerciseTitle.value.trim();
  const notation = elements.notationEditor.value.trim();
  if (!title) {
    showMessage(elements.libraryMessage, "Enter an exercise name before saving.", true);
    return;
  }

  try {
    parseNotation(notation);
    const existing = personalExercises.find((exercise) => exercise.key === editingKey);
    const saved = existing
      ? { ...existing, title, notation }
      : { id: createExerciseId(), title, notation, section: "Personal", builtin: false };
    if (existing) {
      personalExercises = personalExercises.map((exercise) =>
        exercise.key === existing.key ? saved : exercise
      );
    } else {
      personalExercises.push(saved);
    }
    saved.key = `personal:${saved.id}`;
    persistPersonalExercises();
    editingKey = saved.key;
    refreshPracticeOptions(saved.key);
    renderLibraryList(saved.key);
    loadLibraryExercise(saved);
    renderPracticeExercise(saved);
    showMessage(elements.libraryMessage, `Saved "${saved.title}" on this device.`);
  } catch (error) {
    showMessage(elements.libraryMessage, error.message, true);
  }
}

function deleteLibraryExercise() {
  const exercise = getExercise(editingKey);
  if (!exercise || exercise.builtin) {
    showMessage(elements.libraryMessage, "Select a personal exercise to delete.", true);
    return;
  }
  if (!window.confirm(`Delete "${exercise.title}" from this device?`)) {
    return;
  }

  personalExercises = personalExercises.filter((item) => item.key !== exercise.key);
  try {
    persistPersonalExercises();
    refreshPracticeOptions();
    renderLibraryList();
    loadLibraryExercise(null);
    const first = allExercises()[0];
    if (first) {
      renderPracticeExercise(first);
      refreshPracticeOptions(first.key);
    }
    showMessage(elements.libraryMessage, "Exercise deleted.");
  } catch (error) {
    showMessage(elements.libraryMessage, error.message, true);
  }
}

function activateTab(tabName) {
  const practiceSelected = tabName === "practice";
  elements.practicePanel.hidden = !practiceSelected;
  elements.libraryPanel.hidden = practiceSelected;
  elements.practiceTab.classList.toggle("is-active", practiceSelected);
  elements.libraryTab.classList.toggle("is-active", !practiceSelected);
  elements.practiceTab.setAttribute("aria-selected", String(practiceSelected));
  elements.libraryTab.setAttribute("aria-selected", String(!practiceSelected));
}

function adjustSelectedNote(change) {
  if (selectedNoteIndex === null || !currentNotes[selectedNoteIndex]) {
    showMessage(elements.practiceMessage, "Select a note row first.");
    return;
  }
  const note = currentNotes[selectedNoteIndex];
  const adjusted = Math.round((note.beats + change) * 100) / 100;
  if (adjusted < 0.25 || adjusted > MAX_NOTE_BEATS) {
    showMessage(elements.practiceMessage, `Hold must stay between 0.25 and ${MAX_NOTE_BEATS} beats.`);
    return;
  }
  note.beats = adjusted;
  renderSequence(currentNotes);
  renderNoteTable(currentNotes);
  showMessage(elements.practiceMessage, "Hold updated. Save in the library to keep this change.");
}

function getAudioContext() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) {
    throw new Error("This browser does not support Web Audio playback.");
  }
  if (!audioContext) {
    audioContext = new Context({ sampleRate: SAMPLE_RATE });
  }
  return audioContext;
}

function trimAudioOnset(buffer, note, context) {
  const samples = buffer.getChannelData(0);
  let peak = 0;
  for (const sample of samples) {
    peak = Math.max(peak, Math.abs(sample));
  }
  if (peak === 0) {
    throw new Error(`The ${SWARAS[note.symbol]} recording contains no audio.`);
  }

  const hasLongSwell = note.octaveShift === 0 && ["S", "M"].includes(note.symbol);
  const onsetRatio = hasLongSwell ? 0.12 : 0.005;
  const threshold = Math.max(1 / 32768, Math.round(peak * 32768 * onsetRatio) / 32768);
  const windowSize = Math.max(1, Math.floor(buffer.sampleRate / 200));
  let onset = -1;

  for (let windowStart = 0; windowStart < samples.length; windowStart += windowSize) {
    const windowEnd = Math.min(windowStart + windowSize, samples.length);
    let windowPeak = 0;
    for (let index = windowStart; index < windowEnd; index += 1) {
      windowPeak = Math.max(windowPeak, Math.abs(samples[index]));
    }
    if (windowPeak >= threshold) {
      onset = windowStart;
      break;
    }
  }
  if (onset < 0) {
    throw new Error(`The ${SWARAS[note.symbol]} recording has no detectable audio onset.`);
  }

  const trimStart = Math.max(0, onset - Math.floor(buffer.sampleRate * 0.003));
  if (trimStart === 0) {
    return buffer;
  }

  const trimmed = context.createBuffer(
    buffer.numberOfChannels,
    buffer.length - trimStart,
    buffer.sampleRate
  );
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    trimmed.getChannelData(channel).set(buffer.getChannelData(channel).subarray(trimStart));
  }
  return trimmed;
}

async function loadSample(note, context) {
  const sampleKey = `${note.symbol}:${note.octaveShift}`;
  const filename = NOTE_SAMPLE_FILES[sampleKey];
  if (!filename) {
    throw new Error(
      `No supplied harmonium recording is available for ${formatNote(note)}. Choose notes with supplied recordings.`
    );
  }
  if (!sampleCache.has(sampleKey)) {
    const samplePromise = fetch(`./assets/note_samples/${filename}`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Could not load the recording ${filename} (HTTP ${response.status}).`);
        }
        return response.arrayBuffer();
      })
      .then((data) => context.decodeAudioData(data))
      .then((buffer) => trimAudioOnset(buffer, note, context));
    sampleCache.set(sampleKey, samplePromise);
  }
  return sampleCache.get(sampleKey);
}

async function renderAudioBuffer(entries, tempo, context) {
  const OfflineContext = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineContext) {
    throw new Error("This browser does not support offline audio rendering.");
  }

  const secondsPerBeat = 60 / tempo;
  const duration = entries.reduce((sum, entry) => sum + entry.note.beats * secondsPerBeat, 0);
  const frameCount = Math.ceil(duration * SAMPLE_RATE);
  if (!frameCount) {
    throw new Error("This exercise has no playable duration.");
  }

  const samples = new Map();
  await Promise.all(
    entries
      .filter((entry) => !entry.note.isPause)
      .map(async ({ note }) => {
        const key = `${note.symbol}:${note.octaveShift}`;
        if (!samples.has(key)) {
          samples.set(key, await loadSample(note, context));
        }
      })
  );

  const offline = new OfflineContext(1, frameCount, SAMPLE_RATE);
  let time = 0;
  let previousGain = null;

  for (const { note } of entries) {
    const noteDuration = note.beats * secondsPerBeat;
    if (note.isPause) {
      if (previousGain) {
        const fadeStart = Math.max(0, time - 0.01);
        previousGain.gain.cancelScheduledValues(fadeStart);
        previousGain.gain.setValueAtTime(0.72, fadeStart);
        previousGain.gain.linearRampToValueAtTime(0, time);
        previousGain = null;
      }
      time += noteDuration;
      continue;
    }

    const key = `${note.symbol}:${note.octaveShift}`;
    const buffer = samples.get(key);
    if (noteDuration > buffer.duration) {
      throw new Error(
        `The ${SWARAS[note.symbol]} recording lasts ${buffer.duration.toFixed(1)} seconds, ` +
          `but this hold needs about ${noteDuration.toFixed(1)} seconds. Shorten the hold.`
      );
    }

    if (previousGain) {
      const fadeStart = Math.max(0, time - 0.01);
      previousGain.gain.cancelScheduledValues(fadeStart);
      previousGain.gain.setValueAtTime(0.72, fadeStart);
      previousGain.gain.linearRampToValueAtTime(0, time);
    }

    const source = offline.createBufferSource();
    const gain = offline.createGain();
    source.buffer = buffer;
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.72, time + Math.min(0.01, noteDuration));
    source.connect(gain);
    gain.connect(offline.destination);
    source.start(time, 0, noteDuration);
    source.stop(time + noteDuration);
    previousGain = gain;
    time += noteDuration;
  }

  if (previousGain) {
    const fadeStart = Math.max(0, duration - 0.04);
    previousGain.gain.cancelScheduledValues(fadeStart);
    previousGain.gain.setValueAtTime(0.72, fadeStart);
    previousGain.gain.linearRampToValueAtTime(0, duration);
  }
  return offline.startRendering();
}

function orderedPlaybackEntries() {
  const ascending = currentNotes.map((note, index) => ({ note, index }));
  switch (elements.direction.value) {
    case "Reverse":
      return [...ascending].reverse();
    case "Up & back":
      return [...ascending, ...ascending.slice().reverse()];
    default:
      return ascending;
  }
}

function scheduleNoteHighlights(entries, tempo, looping, generation, startAt) {
  let position = 0;
  let deadline = startAt;

  const advance = () => {
    if (generation !== playbackGeneration || !activePlayback) {
      return;
    }
    if (position >= entries.length) {
      if (!looping) {
        return;
      }
      position = 0;
    }

    const entry = entries[position];
    position += 1;
    setActiveNote(entry.index);
    deadline += entry.note.beats * 60000 / tempo;
    flashTimer = window.setTimeout(advance, Math.max(0, deadline - performance.now()));
  };

  flashTimer = window.setTimeout(advance, Math.max(0, startAt - performance.now()));
}

function stopPlayback(showStopped = true) {
  playbackGeneration += 1;
  activePlayback = false;
  preparingPlayback = false;
  if (flashTimer !== null) {
    window.clearTimeout(flashTimer);
    flashTimer = null;
  }
  if (activeSource) {
    activeSource.stop();
    activeSource = null;
  }
  setActiveNote(null);
  elements.play.disabled = false;
  if (showStopped) {
    showMessage(elements.playbackStatus, "Stopped.");
  } else if (!currentExercise) {
    showMessage(elements.playbackStatus, "Ready to play");
  }
}

async function startPlayback() {
  if (activePlayback || preparingPlayback) {
    return;
  }
  if (!currentNotes.length) {
    showMessage(elements.practiceMessage, "Choose an exercise first.", true);
    return;
  }

  const tempo = Number(elements.tempo.value);
  const repeatCount = Number(elements.repeatCount.value);
  if (!Number.isInteger(tempo) || tempo < 30 || tempo > 240) {
    showMessage(elements.practiceMessage, "Tempo must be a whole number from 30 to 240 BPM.", true);
    return;
  }
  if (!Number.isInteger(repeatCount) || repeatCount < 1 || repeatCount > MAX_REPEATS) {
    showMessage(elements.practiceMessage, `Repeat must be a whole number from 1 to ${MAX_REPEATS}.`, true);
    return;
  }

  const looping = elements.loopPlayback.checked;
  const onePass = orderedPlaybackEntries();
  const entries = looping
    ? onePass
    : Array.from({ length: repeatCount }, () => onePass).flat();
  const duration = entries.reduce((sum, entry) => sum + entry.note.beats * 60 / tempo, 0);
  if (duration > MAX_PLAY_SECONDS) {
    showMessage(elements.practiceMessage, `Playback is limited to ${MAX_PLAY_SECONDS} seconds. Reduce repeats.`, true);
    return;
  }

  const generation = ++playbackGeneration;
  preparingPlayback = true;
  elements.play.disabled = true;
  showMessage(elements.playbackStatus, "Preparing harmonium playback…");
  showMessage(elements.practiceMessage, "");

  try {
    const context = getAudioContext();
    await context.resume();
    const audioBuffer = await renderAudioBuffer(entries, tempo, context);
    if (generation !== playbackGeneration) {
      return;
    }

    const source = context.createBufferSource();
    source.buffer = audioBuffer;
    source.loop = looping;
    const startAt = context.currentTime + 0.06;
    const startAtPerformance = performance.now() + 60;
    source.onended = () => {
      if (generation !== playbackGeneration) {
        return;
      }
      activeSource = null;
      activePlayback = false;
      preparingPlayback = false;
      if (flashTimer !== null) {
        window.clearTimeout(flashTimer);
        flashTimer = null;
      }
      setActiveNote(null);
      elements.play.disabled = false;
      showMessage(elements.playbackStatus, "Exercise complete.");
    };
    source.connect(context.destination);
    source.start(startAt);
    activeSource = source;
    preparingPlayback = false;
    activePlayback = true;
    showMessage(elements.playbackStatus, looping ? "Looping. Press Stop when done." : "Playing...");
    scheduleNoteHighlights(entries, tempo, looping, generation, startAtPerformance);
  } catch (error) {
    if (generation === playbackGeneration) {
      preparingPlayback = false;
      elements.play.disabled = false;
      showMessage(elements.playbackStatus, "Playback could not be prepared.");
      showMessage(elements.practiceMessage, error.message, true);
    }
  }
}

async function loadPresets() {
  const loaded = await Promise.all(
    PRESET_FILES.map(async (path) => {
      const response = await fetch(path);
      if (!response.ok) {
        throw new Error(`Could not load preset ${path} (HTTP ${response.status}).`);
      }
      const exercise = await response.json();
      if (
        typeof exercise.title !== "string" ||
        typeof exercise.notation !== "string" ||
        typeof exercise.section !== "string"
      ) {
        throw new Error(`Preset ${path} is missing its title, section, or notation.`);
      }
      parseNotation(exercise.notation);
      return { ...exercise, builtin: true };
    })
  );
  presetExercises = loaded.map((exercise) => ({ ...exercise, key: exerciseKey(exercise) }));
}

function setLoopControls() {
  elements.repeatCount.disabled = elements.loopPlayback.checked;
}

function bindEvents() {
  elements.practiceTab.addEventListener("click", () => activateTab("practice"));
  elements.libraryTab.addEventListener("click", () => activateTab("library"));
  elements.practiceExercise.addEventListener("change", () => {
    const exercise = getExercise(elements.practiceExercise.value);
    if (exercise) {
      renderPracticeExercise(exercise);
    }
  });
  elements.noteRows.addEventListener("click", (event) => {
    const row = event.target.closest("tr[data-index]");
    if (!row) {
      return;
    }
    selectedNoteIndex = Number(row.dataset.index);
    renderNoteTable(currentNotes);
  });
  elements.stretchNote.addEventListener("click", () => adjustSelectedNote(0.25));
  elements.shortenNote.addEventListener("click", () => adjustSelectedNote(-0.25));
  elements.play.addEventListener("click", () => void startPlayback());
  elements.stop.addEventListener("click", () => stopPlayback());
  elements.loopPlayback.addEventListener("change", setLoopControls);
  elements.exerciseSearch.addEventListener("input", () => renderLibraryList(editingKey));
  elements.exerciseList.addEventListener("change", () => {
    const exercise = getExercise(elements.exerciseList.value);
    loadLibraryExercise(exercise);
  });
  elements.notationEditor.addEventListener("input", () => {
    try {
      parseNotation(elements.notationEditor.value);
      showMessage(elements.libraryMessage, "Notation is valid.");
    } catch (error) {
      showMessage(elements.libraryMessage, error.message, true);
    }
  });
  elements.insertPause.addEventListener("click", () => {
    const input = elements.notationEditor;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const before = input.value.slice(0, start);
    const after = input.value.slice(end);
    const prefix = before && !/\s$/.test(before) ? " " : "";
    const suffix = after && !/^\s/.test(after) ? " " : " ";
    const inserted = `${prefix}Pause${suffix}`;
    input.setRangeText(inserted, start, end, "end");
    input.focus();
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  elements.saveExercise.addEventListener("click", saveLibraryExercise);
  elements.newExercise.addEventListener("click", () => {
    elements.exerciseList.value = "";
    loadLibraryExercise(null);
  });
  elements.deleteExercise.addEventListener("click", deleteLibraryExercise);
  window.addEventListener("beforeunload", () => stopPlayback(false));
}

async function initialize() {
  bindEvents();
  setLoopControls();
  personalExercises = readPersonalExercises();
  try {
    await loadPresets();
    refreshPracticeOptions();
    renderLibraryList();
    const firstExercise = allExercises()[0];
    if (firstExercise) {
      renderPracticeExercise(firstExercise);
      refreshPracticeOptions(firstExercise.key);
      renderLibraryList();
      loadLibraryExercise(firstExercise);
    }
  } catch (error) {
    elements.activeTitle.textContent = "Could not load exercises";
    showMessage(elements.practiceMessage, error.message, true);
    showMessage(elements.playbackStatus, "Check the connection and reload this page.");
  }
}

void initialize();
