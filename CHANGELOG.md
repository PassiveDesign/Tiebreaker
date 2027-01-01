# Changelog

## 0.1.0

The foundation and the import.

- One container, port 8486, data in `/config`, running as a user you choose.
- Accounts with a one-time setup code, protection against requests from other sites, and a limit
  on sign-in attempts.
- A BG Stats export can be imported over the API: a preview that changes nothing, then all of it or
  nothing. Importing again adds only what is new, and an import never deletes.
- History, new plays with a suggested winner, and counts over the API.
- A small web app: first account, sign-in, Home with counts, Settings.
- `scripts/check_export.py` prints the counts of an export without any name.

No backups yet, and no screens for importing or history.
