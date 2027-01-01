# Score sheets

A score sheet is the pad of a game as a form: lines to fill in for each person, which add up to the
total.

## Build one

**Games, players and places → Sheets** of the game, or **Score sheets of this game** where you start
one. Building and changing need a connection; scoring on a sheet does not.

A sheet has **groups** of lines and **rounds**, which are groups that can be used again. Each may have
a name, a subtotal, and for a round a highest number of times. A line has:

| Setting | Meaning |
|---|---|
| Name | `{row}` in it becomes 1, 2, 3 for each copy of the line |
| Colour | One of twelve, or none |
| Counts | **Plus** adds to the total. **Minus** takes away, however the number is typed |
| Kind | **Number**: typed, sums such as `23+4` allowed. **Tick**: each person or not, worth its points. **Choose one person**: one of them or nobody |
| Can be added again | The line can be repeated while scoring |
| Extra | Marked as extra |
| Only with these expansions | Shown when one of them is played |
| From how many, up to how many people | Shown only for that many |

A line that already holds a number stays shown, whatever its conditions say.

## Use one

The sheet marked **usual** is chosen when you start a game; pick another, or **Plain total**. The
score of each person is what their lines add up to. **Hide totals** hides totals and subtotals.

## Changing a sheet

Every change to its lines makes a new **version**. A play keeps the version it was scored with, and so
does a game already begun. **Play again** takes the newest.

When you correct a play, a score you did not touch stays as recorded, also where it differs from what
the lines add up to; the play says so.

**Copy to another game** makes a sheet of its own there.

## Sheets from BG Stats

Each layout in the export becomes a sheet of its game, and filled-in sheets are shown line by line.
Lines, groups, rounds, repeats, colours, minus, extra, ticks, choices and the expansion and
player-count conditions are read. Labels are shown in the sheet's own language. A colour that is not
a hex value is not drawn.

Not read: any way of scoring other than adding up, and subtotals typed by hand. Empty repeated lines
of plays imported before version 0.3.0 are not recovered.
