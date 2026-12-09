# Quiz Community

A web app where students turn a handout (PDF or DOCX) into a quiz, then play it alone or with friends as short
minigames. Players share quiz folders, add friends, join live games with a Game ID, and report bad content. An admin
panel lets staff manage players, reports, quizzes and live games.

- **Frontend:** plain HTML, CSS and JavaScript (no framework), Phaser 3 for the minigames
- **Backend:** Node.js + Express
- **Database and login:** Firebase Authentication (email and password) + Cloud Firestore
- **Quiz writing:** Google Gemini API (optional; without a key the app uses built-in sample questions)

Dev: Logdonio, Ducoy
Documentation: Deseo, Andres, Rueda
---

## Contents

1. [Quick start (first time after cloning)](#1-quick-start-first-time-after-cloning)
2. [System architecture](#2-system-architecture)
3. [Backend](#3-backend)
4. [Frontend](#4-frontend)
5. [The game](#5-the-game)
6. [Firebase setup](#6-firebase-setup)
7. [Gemini API setup (where the key goes)](#7-gemini-api-setup-where-the-key-goes)
8. [Making an admin account](#8-making-an-admin-account)
9. [Project files](#9-project-files)
10. [Troubleshooting](#10-troubleshooting)
11. [Credits](#11-credits)

---

## 1. Quick start (first time after cloning)

You need **Node.js 20 or newer** (`node -v` to check) and a Firebase project (section 6).

```bash
git clone https://github.com/fsshh/SWE_Project_Finals.git
cd SWE_Project_Finals
npm install
```

Create a file named **`.env.local`** in the project folder (next to `server.js`) with these lines:

```env
PORT=3000
FIREBASE_PROJECT_ID=
FIREBASE_API_KEY=
GOOGLE_APPLICATION_CREDENTIALS=
GEMINI_API_KEY=
```

Fill in the values (section 6 for Firebase, section 7 for Gemini), then start the server:

```bash
npm start
```

Open **http://localhost:3000** in your browser. Register an account and you are in.

> **No keys are in this repository.** `.env.local`, every other `.env` file and the service account file are listed
> in `.gitignore`. Never commit them and never paste a real key into any file that is pushed.

### The GitHub Pages site

The Pages workflow (`.github/workflows/pages.yml`) publishes only the static files. Pages cannot run `server.js`, so
login, quizzes, multiplayer and the admin panel do not work there. It only shows the screens. To use the whole app,
run it locally with `npm start`.

---

## 2. System architecture

```text
 BROWSER (frontend)                         SERVER (backend, Node + Express)            GOOGLE CLOUD
 ------------------                         --------------------------------            ------------
 login_register.html  --- 1. sign in ----------------------------------------------->  Firebase Auth
                      <-- ID token -----------------------------------------------      (email + password)
                      --- 2. ID token ----> server.js
                                            verifies the token (Admin SDK)
                      <-- session cookie -- keeps the session in memory

 home.html                                  server.js      users, friends, folders  <->  Cloud Firestore
  + quiz-folders.js   --- /api/... -------> quiz-api.js    quizzes, lobbies, scores <->  (Admin SDK only)
  + quiz-flow.js        (fetch, JSON,       admin-api.js   admin panel, reports     <->
  + report.js            cookie attached)   quiz-writer.js handout -> questions ----->  Gemini API
  + games/ (Phaser)                                                                     (optional)

 admin.html + admin.js --- /api/admin/... -> admin-api.js (checks role = "admin" on every request)
```

How the parts fit:

- **The browser never talks to Firestore.** Every read and write goes through the Express server, which uses the
  Firebase Admin SDK. This keeps the rules simple: Firestore can be fully closed to browsers.
- **The browser talks to Firebase only to sign in.** It sends the email and password to Firebase Authentication,
  gets an ID token back, and hands that token to the server. The server checks it and opens a session.
- **Scores are worked out on the server.** The browser sends the answers it gave. The server compares them with the
  answer key and adds up the points, so a player cannot send a fake score.
- **Live games (lobbies) live in server memory.** Players' browsers ask the server for the lobby state about once a
  second (polling). This is enough for one classroom, with no extra service to set up.

---

## 3. Backend

Entry point: `server.js` (`npm start` runs `node server.js`). It loads `.env.local`, connects to Firebase and mounts
the other route files.

| File | What it does |
|---|---|
| `server.js` | Express app, static files, register / login / logout, sessions, profile and photos, quiz folders, friends, user search. Mounts the two files below. |
| `quiz-api.js` | Making quizzes from a handout, editing and deleting quizzes, solo results, lobbies (create, join, admit, remove, invite, start, progress, quit, results), scoring. |
| `admin-api.js` | The admin panel API (players, suspend / ban / lift, reports, quiz visibility, live games, end game) and the report button every player has. |
| `quiz-writer.js` | Turns an uploaded PDF or DOCX into questions with the Gemini API. Falls back to sample questions with no key. |
| `sample-questions.js` | 90 built-in Software Engineering questions, used when there is no Gemini key. |
| `schema.sql` | The old PostgreSQL schema from before the move to Firebase. **Not used any more**; kept for reference. |

### Sessions and login

1. The browser signs in with Firebase Authentication and gets an ID token.
2. `POST /api/login` (or `/api/register`) sends the token to the server.
3. The server verifies it with the Admin SDK, checks the account is not suspended or banned, and sets an
   `HttpOnly` cookie named `quiz_session` (7 days).
4. Every protected route checks that cookie. Sessions are kept in server memory, so **restarting the server logs
   everyone out.**

### Main API routes

| Area | Routes |
|---|---|
| Account | `POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me`, `PATCH /api/me/photos` |
| Folders | `GET/POST /api/quiz-folders`, `PATCH/DELETE /api/quiz-folders/:folderId`, `GET /api/public-folders` |
| Friends | `GET /api/users`, `GET/POST /api/friends`, `PATCH /api/friends/:id/accept`, `DELETE /api/friends/:id` |
| Quizzes | `POST /api/quizzes/generate`, `GET/PUT/DELETE /api/quizzes/:quizId`, `POST /api/quizzes/:quizId/regenerate`, `POST /api/quizzes/:quizId/results` |
| Lobbies | `POST /api/lobbies`, `GET /api/lobbies/:code`, then `/join`, `/leave`, `/quit`, `/admit`, `/remove`, `/invite`, `/start`, `/questions`, `/progress`, `/marks`, `/finish`, `/results`; `GET /api/invites` |
| Reports | `POST /api/reports` |
| Admin | `/api/admin/summary`, `/players`, `/players/:id`, `/players/:id/suspend`, `/players/:id/lift`, `/reports`, `/reports/:id/resolve`, `/folders`, `/folders/:id`, `/folders/:id/visibility`, `/games`, `/games/:code/end` |
| Health | `GET /api/health` |

### Firestore collections

| Collection | Holds |
|---|---|
| `users` | One document per account (id = Firebase Auth uid): name, username, email, `role` (only `"admin"` for staff), suspension / ban fields. |
| `username_index` | Keeps usernames unique (document id = hash of the lowercase username). |
| `profile_media` | Profile and cover photos (size and type checked on the server). |
| `quiz_folders` | Folders, owner and public / private / hidden. |
| `quizzes` | Quizzes inside a folder: type, questions, answer key. |
| `quiz_results` | Saved scores. |
| `friendships` | Friend requests and friends. |
| `reports` | Reports sent with the "!" button, open or done. |

---

## 4. Frontend

Plain HTML, CSS and JavaScript loaded straight by the browser. There is no build step. The server serves the project
folder as static files.

| Page | Scripts | Screens |
|---|---|---|
| `index.html` | none | Redirects to the login page. |
| `login_register.html` | `login_register.js` | Login and register. Staff can type a short name (like `admin`) instead of an email. |
| `home.html` | `home.js`, `quiz-folders.js`, `quiz-flow.js`, `report.js`, `games/...` | Home (public folders, invites), Profile, folders, settings, friends; making a quiz, checking questions, quiz details, lobbies, the games, results, checking answers; the report button. |
| `admin.html` | `admin.js` | Admin panel: Players, Player account, Suspend or ban, Reports, Quizzes, Live games, End game. |

Styles: `style.css` (app), `quiz-flow.css` (quiz, lobby and result screens), `admin.css` (admin panel).
Settings (theme, reduce motion) are kept in the browser's localStorage.

---

## 5. The game

A quiz is played as minigames made with **Phaser 3** (installed from npm, served at `/vendor/phaser.min.js`).

- Every minigame draws on a 1280 x 720 stage that scales to fit any screen.
- `games/shared/quiz-stage.js` holds what all minigames share: the stage, curtains, HUD, timer, how-to-play card,
  READY? GO!, the race track for multiplayer, the answer chip, the pause / quit menu.
- Each minigame only owns its own play area:

| Minigame | Quiz type | How you answer |
|---|---|---|
| **Balloon Pop** (`games/balloon-pop/`) | Multiple Choice, True or False | Click the right balloon (or keys 1-4, T / F). |
| **Door Dash** (`games/door-dash/`) | Multiple Choice, True or False | Walk (arrows or A / D) to the right door and go in (Space / Up / W / Enter), or click the door. |
| **Typing Defense** (`games/typing-defense/`) | Fill in the blank | Type the answer before the slime reaches the tower. |

- Multiple Choice and True or False quizzes are played in **runs of 3-4 questions**, switching between Balloon Pop and
  Door Dash. Everyone in a lobby gets the same minigame at the same time.
- **Scoring (on the server):** 100 points per right answer + up to 20 for speed. Fill in the blank allows one typo;
  each wrong try costs 20 (at least 40 for a right answer). Typing Defense adds +100 for each heart left at the end.
- **Multiplayer:** the host makes a lobby and shares the Game ID (like `K7Q-42M`). Friends join, the host lets them
  in and starts. A race track shows everyone's progress. Between runs a "Room check" card shows how the room is doing;
  the results show a ranking and the hardest question for the room. A player who quits or loses connection for 45
  seconds is shown as "left" and the game goes on for the others.
- **Pause / quit:** the button at the top left or **Esc**. Solo pauses the game; multiplayer opens a menu while the
  game keeps going.

---

## 6. Firebase setup

The app uses **Firebase Authentication** (email and password) and **Cloud Firestore**. It does not use Firebase
Storage. The free Spark plan is enough.

1. Go to the [Firebase console](https://console.firebase.google.com/) and **create a project**.
2. **Authentication:** Build -> Authentication -> Get started -> Sign-in method -> enable **Email/Password**.
3. **Firestore:** Build -> Firestore Database -> Create database (pick a location near you).
4. **Firestore rules:** the browser never reads Firestore (only the server does, and the Admin SDK skips the rules),
   so close the database to browsers. Firestore -> Rules:

   ```text
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /{document=**} {
         allow read, write: if false;
       }
     }
   }
   ```

5. **Project ID and Web API key:** Project settings (gear icon) -> General.
   - Project ID -> `FIREBASE_PROJECT_ID`
   - Web API Key -> `FIREBASE_API_KEY`

   The Web API key is used by the browser to sign in, so it is not a secret on its own. It is still best to keep it
   out of the repository, and to limit it in Google Cloud Console -> APIs & Services -> Credentials -> your key ->
   API restrictions -> **Identity Toolkit API** only.
6. **Service account (the server's key - this one IS secret):** Project settings -> Service accounts ->
   **Generate new private key**. A JSON file downloads.
   - Save it **outside** the project folder, so it can never be committed by mistake.
   - Put its full path in `.env.local`, for example:

     ```env
     GOOGLE_APPLICATION_CREDENTIALS=C:/keys/my-project-service-account.json
     ```

   - Or, instead of a file path, paste the whole JSON on one line as `FIREBASE_SERVICE_ACCOUNT_JSON=` (useful on a
     hosting service). Use one of the two, not both.
7. Run `npm start`. The console prints `Quiz Community running at http://localhost:3000 (Firestore)`.

The collections in section 3 are created by the app the first time they are used. Nothing has to be made by hand
except the admin role (section 8).

---

## 7. Gemini API setup (where the key goes)

When a player uploads a handout, `quiz-writer.js` sends it to the Gemini API and asks for questions of the chosen
type (Multiple Choice, True or False, Fill in the blank). The answers must come from the handout only; text inside the
handout is treated as content, never as instructions.

How it works:

1. The browser uploads the file (PDF or DOCX, up to 8 MB; the server checks the type, size and file signature).
2. **PDF:** sent to Gemini as a file. **DOCX:** the server reads the text out of the file and sends the text.
3. The request asks for JSON in a fixed shape (question, choices, answer), so the reply can be read safely.
4. The server cleans the questions (4 choices for Multiple Choice, True / False, no choices for Fill in the blank),
   saves the quiz as a draft, and the player checks and edits them before saving.
5. Model: `gemini-flash-lite-latest` (fast, about 2-3 seconds for 10 questions). If it is busy or over its limit, the
   server tries `gemini-flash-latest` once. A friendly message is shown if both fail.

**No key = still works.** If `GEMINI_API_KEY` is empty, the app makes quizzes from the 90 built-in sample questions,
so everything else can be tested without a key.

### Getting a key and where to put it

1. Go to **[Google AI Studio -> API keys](https://aistudio.google.com/apikey)** and sign in with a Google account.
2. Click **Create API key** (make or pick a project). Copy the key.
   - Keep the project **without billing** to stay on the free tier (it then cannot be charged).
3. Open **`.env.local`** in the project folder (the same file as the Firebase settings, next to `server.js`) and
   paste the key after the `=`:

   ```env
   GEMINI_API_KEY=paste-your-key-here
   ```

4. Optional: choose another model with `GEMINI_MODEL=` (default `gemini-flash-lite-latest`).
5. **Restart the server** (`Ctrl + C`, then `npm start`). The key is read only when the server starts.

The key stays on the server. It is sent only from `quiz-writer.js` to Google, in a request header, and never reaches
the browser. Do not put it in any `.js`, `.html` or committed file.

---

## 8. Making an admin account

The admin role can only be given by hand in the Firebase console. The app never sets it, and every `/api/admin` route
checks it on the server.

1. Register a normal account in the app.
2. Firebase console -> Firestore -> `users` -> open that account's document -> **Add field**:
   `role` (string) = `admin`.
3. Log out and log in again. Admins land on `admin.html` instead of Home.

Short-name login: if the account's email is `<name>@quiz-community.test` (for example `admin@quiz-community.test`),
you can log in by typing only `admin`.

Admins can search and view players, suspend (1 / 3 / 7 / 30 days) or ban with a reason the player sees, lift a
suspension, handle reports, hide or unhide quiz folders, watch live games and end a game. A suspended or banned player
cannot log in and is logged out at once.

---

## 9. Project files

```text
SWE_Project_Finals/
  server.js              Express server, login, sessions, profile, folders, friends
  quiz-api.js            quizzes, lobbies, scoring
  admin-api.js           admin panel API + reports
  quiz-writer.js         handout -> questions (Gemini, or sample questions)
  sample-questions.js    built-in questions
  schema.sql             old PostgreSQL schema (not used)
  index.html             redirect to login
  login_register.html/.js
  home.html / home.js    Home, Profile, settings, friends
  quiz-folders.js        folder lists and cards
  quiz-flow.js/.css      make quiz, check questions, lobby, play, results
  report.js              the "!" report button and dialogs
  admin.html/.js/.css    admin panel
  style.css              app styles
  images/                placeholder pictures
  games/
    shared/              quiz-stage.js + shared art and sounds
    balloon-pop/         Balloon Pop
    door-dash/           Door Dash
    typing-defense/      Typing Defense
    fonts/               Fredoka (SIL Open Font License)
  .github/workflows/     GitHub Pages (static screens only)
  .env.local             YOUR settings and keys - not in the repo, never commit
```

---

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| `Set FIREBASE_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS.` | `.env.local` is missing, misnamed or not next to `server.js`, or the service account line is empty. |
| `Firebase Authentication API key is not configured.` | `FIREBASE_API_KEY` is empty in `.env.local`. Restart the server after fixing. |
| Login says the account has no profile | The Firebase account exists but was never registered in the app. Register first. |
| Quizzes come out as Software Engineering samples | `GEMINI_API_KEY` is empty or the server was not restarted after adding it. |
| "The free AI limit is used up for now" | The free tier allows a few requests per minute. Wait a minute and try again. |
| Everyone got logged out / lobbies disappeared | The server restarted. Sessions and live lobbies are kept in memory. |
| No minigames on the page | Run `npm install` (Phaser comes from npm) and open the app through `npm start`, not by double-clicking the HTML file. |
| Port 3000 already in use | Set another port in `.env.local`, for example `PORT=3001`. |

---

## 11. Credits

- Game art and sounds: [Kenney](https://kenney.nl) (CC0). License files are in each `assets/` folder.
- Font: Fredoka, from Google Fonts (SIL Open Font License, `games/fonts/OFL.txt`).
- Game engine: [Phaser 3](https://phaser.io) (MIT).
