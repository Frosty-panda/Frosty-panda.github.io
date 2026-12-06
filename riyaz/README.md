# SaReGa web app

This is the static browser version of the SaReGa practice app, published at
`https://frosty-panda.com/riyaz/`. It uses the WAV recordings with the Web Audio API, trims their quiet lead-in
to match the desktop app, and has no server-side runtime or package dependencies.

To test it locally, run `py -3 -m http.server 8000` from the website repository
root, then open `http://localhost:8000/riyaz/`. The exercise presets and audio
samples are stored alongside the app. Personal exercises are saved in the
browser's local storage on the current device.
