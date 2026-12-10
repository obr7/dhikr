# ذِكر · Dhikr

A free, minimal Arabic app for the morning and evening adhkar, with a full-screen tap counter.

- Content: the 24 morning and evening adhkar of Hisn al-Muslim (text from hisnmuslim.com).
- Works offline and can be added to the iPhone home screen.
- Progress is saved on the device. With an optional account (6-digit code by email, Supabase) progress and the calendar sync between devices.

## Files
- `index.html`, `style.css`, `app.js`: the app (plain HTML, CSS, JavaScript).
- `data/adhkar.json`: the adhkar, their counts and the evening wording.
- `sw.js`, `manifest.json`, `icons/`: offline support and home-screen install.
- `sync.js`, `config.js`: sign-in and sync (Supabase). `vendor/supabase.js`: supabase-js 2.119.2 (MIT).
- `fonts/`: Amiri and Tajawal (SIL Open Font License, see the OFL files).

## Run locally
Open a terminal in this folder and run `python -m http.server`, then open http://localhost:8000.
