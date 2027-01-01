# Using Tiebreaker without a connection

## It needs HTTPS

A browser keeps an app for offline use only over HTTPS, or on `localhost`. Set that up first:
[HTTPS.md](HTTPS.md). Over plain HTTP, Tiebreaker works only while the server is in reach.

Open the app once at home and wait for **Up to date** on Home. From then on the phone holds what it
needs. Installing it to the home screen is done from the browser's menu.

## What works without a connection

| Works | Needs the server |
|---|---|
| The history, its search and filters, and each play | Correcting, ignoring or deleting an uploaded play, and the bin |
| All statistics | Renaming and joining games, people and places |
| Scoring a game, on a sheet too, and recording a past play | Building, changing and copying score sheets |
| Adding a game, guest, place or expansion while doing so | Choosing between two records of one game |
| Reading what waits to upload, and discarding what was refused | The import, export, backups, accounts and signing out |

The controls of the right-hand column stay where they are, greyed out, with **Needs a connection**.

The app also opens when your session has ended. It says so, shows what the phone holds, and sends
nothing until you sign in again.

## Uploading

What you record is written to the phone first and sent when the server answers. **It is sent only
while the app is open**: open it once when you are home. Home says how many things wait, and the
list under that line says which. Each stays until the server has confirmed it, and sending one twice
adds it once.

A play keeps the time it was scored, corrected for a phone clock that is wrong.

**Not accepted.** If the server refuses something, it is kept and shown with the reason. **Try
again**, **Open again** (a play, to put it right) or **Discard**. Only Discard removes it.

## The same game scored twice

If two phones record what may be one game, both plays are kept, and both count, until somebody says:
**Two plays may be one game** on Home leads to both side by side. Keep both, or keep one; the other
then goes to the bin for 30 days.

Names are compared, so a guest typed on both phones is found. Join the two records of that guest
under **Games, players and places** afterwards.

## What the phone holds

A copy of the household's games, people, places, sheets and plays; what waits to upload; and games in
progress. Signing out deletes the copy. What waits and the games in progress stay, for the same person
to sign in again. Others with the same phone can read the copy while you are signed in, and after
your session has ended.

**A browser may clear a site's storage**, above all when the phone runs short of space. The app asks
it not to, and Settings says under **This phone** whether it promised. Either way, open the app at
home soon after an evening out.

## Updates

When a newer version is on the server, the app says **A new version is ready**. Press **Reload** when
it suits you; a game in progress goes on.
