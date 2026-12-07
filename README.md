# Student and College Management System

A web portal for a college. Students, faculty, section in-charges and an administrator each have their own login and pages, all backed by one database. Built as a learning project for Avanthi Institute of Engineering and Technology.

## Live demo

**Live site:** https://avanthi-sms.onrender.com/

The demo runs on a free host: it sleeps when idle (the first visit can take about a minute) and its data is rebuilt from scratch whenever it restarts. Do not enter real personal data.

## What works today

| Who | Login page | Features |
|---|---|---|
| Student | /login | Dashboard, timetable with syllabus popup, marks and grades, fees view, achievements, activities, notifications |
| Faculty | /teacher-login | Dashboard, marks entry for their own classes, achievements, activities |
| Section in-charge | /teacher-login | Faculty features plus extra rights on their own section |
| Administrator | /admin-login | Command center, add and edit students and faculty, branches, sections, subjects, class assignments, fee records, password requests, notifications |

## Interface previews (not active)

Attendance, question papers (store and publish), the timetable editor, payments and receipts, and the in-charge portal exist only as labelled interface previews. They store nothing and show no real data.

## Tech stack

Node.js 22, Express 5, EJS templates, SQLite (better-sqlite3), bcrypt, express-session, plain CSS.

## Run it locally

1. Install Node.js 22, then clone this repository.
2. Install the packages:

        npm install

3. Copy `.env.example` to `.env` and fill in the settings listed below.
4. Create a session secret and paste it into `.env`:

        node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"

5. Start the server:

        node server.js

6. Open http://localhost:3000. The administrator signs in at /admin-login.

On an empty database the server creates 9 branches, 360 sections and the first administrator from `ADMIN_EMAIL`, `ADMIN_NAME` and `ADMIN_PASSWORD`.

| Setting | Meaning |
|---|---|
| SESSION_SECRET | Long random text used to sign login cookies. Required. |
| ADMIN_EMAIL, ADMIN_NAME, ADMIN_PASSWORD | Creates the first administrator. The password needs 12+ characters and three kinds of characters. |
| NODE_ENV | Set to production on the live site. |
| BASE_URL | The public address, used inside reset links. |
| MAIL_MODE, SMTP_* | Optional email. Leave unset to use the admin-approval reset flow. |

## Maintenance tools

- Reset the administrator password (hidden input, strength check):

        node scripts/reset-admin.js

- Encrypt or decrypt a private file (for example a backup) with a passphrase:

        node scripts/vault.js encrypt backup.db

## Deploying on Render (free)

Build command `npm install`, start command `node server.js`. Add the settings from the table above in the dashboard. Free instances sleep after 15 minutes of inactivity and their local files, including the SQLite database, are lost on every restart. The startup step rebuilds the structure and the administrator each time.

## Security notes

- Passwords are hashed with bcrypt. Secrets live in `.env` or the host settings and are never committed.
- Sessions use HTTP-only, SameSite cookies, Secure on HTTPS, with an 8-hour expiry.
- Roles are checked on the server. Using the wrong portal or opening a forbidden page shows a notice or a 403 page.
- Password reset links are single-use, expire in 30 minutes and are rate limited.
- The database, backups and CSV exports are git-ignored.

## Known limitations and future work

- The free host does not keep data between restarts.
- Not built yet: real attendance, question-paper upload and publishing, the timetable editor, payment recording and receipts, charts, report exports, login attempt limits and CSRF tokens.

## Project layout

- `server.js` main app and routes, `db.js` database and tables
- `lib/` helpers: role checks, notifications, activity log, startup bootstrap
- `adminHome.js`, `manage.js`, `routes-*.js` route modules
- `views/` pages and shared partials, `public/` styles, images and scripts
- `scripts/` recovery and encryption tools