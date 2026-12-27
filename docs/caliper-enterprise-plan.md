# Caliper enterprise plan

26 December 2026. For approval. Nothing in the app has been changed.

The current mockups score **4.6 out of 10**. They explain one fund's quarter well. They are not yet a tool a firm can run on. This plan gets to 9 in six steps. Each step is usable on its own, and each is designed in the real app on real engine figures, not in another round of drawings.

<!-- figure: hero -->

## Rating

Scored against one question: could a finance team with several funds and 150 investors use this every quarter, and could their auditor rely on it? Two reviews were made separately. Antigravity did not see Claude's scores. On average Claude gives 4.6, and Antigravity 3.5 for the 16 it scored. Antigravity's own overall mark was 3.8.

<!-- figure: rating -->

| Screen, worst first | Claude | Antigravity | Why it loses points |
|---|---|---|---|
| Agent team | 2 | 1.5 | Four invented characters for what fixed rules do. An auditor will ask who they are. |
| Setup | 2.5 | 2.5 | A form 2,676 pixels tall. The document is not beside the term. No matching of the administrator's columns. |
| Sign-off | 3 | 2.5 | 66% blank. No name, no statement being signed, no comparison of the corrected bill with the first. |
| Permissions | 3.5 | 2 | Real limits mixed with switches for the invented staff. Promises "No mistake above your limit gets past." |
| History | 3.5 | 3 | "You" has no name, and nothing shows that the log is unbroken. |
| Start | 4 | 3 | Half the main column says four invented staff are "Ready". |
| Reports | 4 | 4 | Four plain pages with no chart. One investor at a time. No letterhead, file fingerprint or engine version. |
| Empty and loading states | 4.5 | – | Labels wrap word by word. Most of the page is blank. |
| Overview | 5 | 4.5 | 1,633 pixels tall for three issues. Charts have no value axis and no hover. Rises and falls share one colour. |
| Fees table | 5 | 5 | Twelve fees fill the screen. No column chooser, no multiple choice in filters, two fixed amount limits. |
| Investor | 5 | 4.5 | A good single page. No list of investors to arrive from, and the picker has no search. |
| Messages | 5 | 3 | The letter is good. Names are placeholders. Edits happen in the email, so the record keeps a different text. |
| Phone | 5 | – | Reads well in one column. Eleven menu items in a sideways strip, and a rate column cut off. |
| Terms | 5.5 | 4 | "Adds to Q3" is excellent. Seven rows only: no investments, credits or waivers. |
| Where a figure comes from | 6 | 3.5 | Shows the working in plain words. Covers the table, and stops before the cell in the bill. |
| Decisions | 6.5 | 4.5 | The best main screen: one question, two priced answers, a reason kept. One at a time only, and most evidence starts closed. |
| Dark theme | 6.5 | 4 | Calm, and all text passes the contrast rule. Same thin charts. |
| Part-checked and error states | 7 | 4.5 | Honest: "Not known", never zero, and errors name the row. Covers one kind of error. |

<!-- /figure -->

**Also rated.** The real app: 3 (Antigravity 3.5). Right answers, unfinished face: one table, no filters, search or charts, and the working printed as a raw formula. The Valence style shots: 7 (Antigravity 7). Dense and rich, but "verified" changes colour with the theme and a floating AI button covers real buttons. This plan takes its mechanics (tabs with counts, filter chips, marks in column headings, chart types, themes) and leaves its cards and colours.

**Three Antigravity points were checked and not used.** It says Decisions has no box for a reason (it has one), dark pink text is too faint (it measures 7.9 to 1; the rule is 4.5), and sign-off has no second person (it has that step).

### What is wrong, worst first

1. **Half the product is missing.** The words "offset", "carry-forward", "waiver" and "write-down" appear on no screen. The real app already takes all four. The drawings show a smaller product than the one you own.
2. **Drawn for 12 investors and one fund.** One screen holds 12 fees. There is no fund switcher, no list of investors, and one statement at a time.
3. **Little to work with.** There are 23 dropdowns. Each takes one choice, and none has search or counts. No column chooser, saved views or actions on several rows.
4. **Thin charts.** No hover and no value axis. Pressing one chart opens a quarter. None filters the table.
5. **Answers the engine cannot give yet.** LP-07's "two mistakes" and LP-11's "in question" do not exist in the engine. It says "Cause not identified" for LP-07 today. Both mistakes together give 131,572.61 and the bill says 131,572.60, so "to the cent" is also wrong. Seven other amounts are one cent away from the engine.
6. **Four different Q3 totals.** 1,677,645.21, 1,677,645.16, 1,675,723.24 and 1,458,357.54. Each is right for its own purpose. No screen ties them together.
7. **Invented staff.** Reader, Calculator, Challenger and Drafter stand in for fixed rules.
8. **Red and green that look the same.** "Overbilled" and "Matches" measure 2.9 apart for the most common colour blindness. The minimum is 8. Words save it in tables. Nothing saves it in charts.
9. **Claims that do not hold.** "No mistake above your limit gets past." "Nothing here can be edited." "Nothing is uploaded", beside an option that sends document text to an outside AI service.
10. **Empty space where evidence should be.** Sign-off is 66% blank, History 59%, Reports 57%.

### What stays

- One question with two priced answers.
- Every amount opens its working.
- "Not known" is never shown as zero.
- Serif type only for words quoted from the agreement.
- The "Adds to Q3" column in Terms.
- The warning on LP-07 that fixing one mistake alone makes the fee worse.

### A fault in today's app, to fix first

This is in the real app, not the mockups. Decisions are stored by line number only. A bill with no ID column always numbers its lines L-1, L-2 and so on. When you start the next quarter in the same fund file, a decision on the new L-3 replaces the signed quarter's decision on its own L-3.

I ran the app's own code to check. After the next quarter's decision, the signed one was not found. The record still lists both actions as text. The same happens between the first and the corrected bill of one quarter.

Until it is fixed, keep a copy of each signed fund file before starting the next quarter. The fix is the first job in step 1, because reports, charts across quarters and corrected-bill checks all depend on it.

## What 9 out of 10 means

Each line is a test. A step is finished when its tests pass.

| Test | Today | Target |
|---|---|---|
| Every signed quarter keeps its own decisions | A later quarter can replace them | Always, tested |
| From a total to the cell in the bill | Stops at the working | Three presses |
| Full check of 150 investors and 60 investments | 420 ms, and the screen waits | Same work, screen never waits more than 50 ms |
| Filter, sort or group 150 fees | No filters in the app | Under 100 ms |
| Statements for 150 investors | One at a time in the mockup, none in the app | One action, one ZIP |
| Totals that agree | Four, not tied together | One balance line on every screen, tested |
| Export matches the screen | No table export | Same rows, order and columns, exact cents, tested |
| Every task by keyboard | Not tested | Tested |
| Colour-blind check | 2.9 | 8 or more in all six themes |
| Sample figures come from the engine | Two answers and seven amounts do not | All do |
| A person who has never seen it | Not tried | Finds why LP-02 is wrong and exports the correction, without help |

Times were measured on this computer with the real engine. The 50 ms and 100 ms targets are chosen limits, not measurements.

## Try it

The page version of this plan has a working sample of the Fees screen here, as it will be after step 2.

<!-- figure: try -->

Sample data. Every amount is from the real engine. The pair of mistakes on LP-07 and the open question on LP-11 are not in the engine yet. They arrive in step 2. The sample leaves out some parts, such as Excel export, notes, assigning and moving columns.

## The idea people will remember

A caliper measures a gap. So does this product. One shape, the two jaws, appears everywhere a billed fee is compared with a correct one.

| Size | Where | What it shows |
|---|---|---|
| Logo | Top left, reports | The jaws |
| Row | The Gap column in the fee table | Too much to the right, too little to the left |
| Day chart | Every fee's page | The billed line and the correct line across the quarter. The area between them is the money. |
| Pointer | On the day chart | The jaws close on the difference for the day you point at |
| Rule test | Under the day chart | Each rule Caliper tested, drawn from the correct fee. The one that lands on the billed amount is the cause. |

<!-- figure: gap -->

LP-07 shows why this matters. The bill is $1,921.92 too low, which looks like one small mistake. The day chart shows two: about $5,041 too little until 15 August, then about $3,119 too much. The totals alone hide that.

The rule test is Antigravity's idea. It works because the engine already recalculates the fee once for each rule. For LP-02 in this sample it runs 11 tests: one lands exactly on the bill, six miss, and four make no difference.

## Structure

Seven places instead of eleven. Nothing is lost except the invented staff.

| Place | Replaces | Holds | Main button |
|---|---|---|---|
| Quarter | Overview | The balance line, what needs you, four charts, the checks | Decide 3 fees, then Sign off Q3 2026 |
| Fees | Fees | The full table with every filter, column and view | None. The table is the tool |
| Decisions | Decisions, Messages | The queue, the case, the choice and the message | Record decision |
| Investors | Investors | A list first, then one page per investor | Open |
| Fund | Terms, Setup, Start, part of Permissions | Terms, investors, investments, company income, late investors, administrator, limits | Save as terms version 3 |
| Reports | Reports | Eight reports and packs, with live preview | Save as PDF |
| Record | History, Agent team | Every action, how each fee was checked, files, sign-offs | Save the audit file |

Sign-off is a button at the top right. It opens a full page, because it happens once a quarter.

### Top bar, on every screen

| Part | What it does |
|---|---|
| Fund | Switch fund, with search. Each line shows its quarter, state and number of fees to decide. First choice: All funds |
| Quarter | Switch quarter. Each shows Signed, Draft or Bill missing |
| Bill | Version 1, version 2 and so on, with file name and date. Last choice: Load a corrected bill |
| Compare with | Nothing, last quarter, same quarter last year, an earlier bill |
| State | Draft, Waiting for a second name, or Signed. Press it to see exactly what blocks sign-off |
| Saved | "Saved 09:28", or "3 changes not saved" |
| Find | Ctrl K. Investors, amounts, clauses, screens and actions |
| Display | Theme, layout, row height, figures and dates |
| Sign off | Opens the sign-off page |

### What each screen shows

| Screen | First | Then | Side panel |
|---|---|---|---|
| All funds | Funds by quarter, marked by state | Table: billed, too much, too little, to decide, days left. Totals for each currency, never added together | The fund's quarter |
| Quarter | Balance line. Before the bill arrives, the expected fees | What needs you; corrections still owed from earlier quarters; what makes up the difference; quarter by quarter; why it changed; credits; checks that must add up, including credits brought forward against the administrator's own figure | Whatever you press |
| Fees | Views and filters | Difference chart, table, totals | The fee: Why, Working, Source, Decide |
| Decisions | Queue grouped by shared cause | Day chart, rule test, clause, effect on other quarters | Choices with prices, reason, second name, message |
| Investors | Table of all investors | Fee this year, too much and too little to date, terms that differ, open questions | The investor |
| Investor page | Fees by quarter | Working, promises and side letter, credits, decisions, statements | Any figure's working |
| Fund | Terms with "Adds to Q3" | Tabs for investors, investments, company income, late investors, administrator, limits, versions | The document, open at the page |
| Load a bill | Drop a file or paste from Excel | Match columns, see the rows, check the total, use it | The original file |
| Sign-off | What blocks it, or nothing | Balance line, accepted differences, corrected bill against first bill, the statement, names | Any line |
| Reports | The report as it will print | Contents, letterhead, options, pack | – |
| Record | Newest action | Filters by person, action, item and date; before and after; check that the log is unbroken | The item as it was then |

## Drill path

All funds, Quarter, Investor, Fee, Working, Source. Six levels, and any figure takes you to the next one.

| Press | You get |
|---|---|
| Any amount | Its working |
| Any total | What is in it, and what is left out |
| An investor's name | The investor's page |
| A result, such as Billed too much | The table filtered to it |
| A cause | Every fee with the same cause |
| A bar or point in a chart | The table filtered to it. Press again to open the fee |
| A clause, such as 6.1(b) | The document at that page, with who confirmed it and when |
| A cell, such as C3 | The original bill with that cell marked |
| Bill version 2 | What changed since version 1 |
| A person's name in the record | Everything they recorded |
| Draft | The list of what blocks sign-off |
| A working step | The rule in words, the numbers used, the rounding |

Rules for every level:

- The panel pushes the table aside. It never covers it on a wide screen.
- The path stays at the top of the panel. Press any part to go back.
- Up and Down move to the next fee while the panel stays open.
- Back returns to the same filters, sort order and scroll position.
- Pin holds one fee open while you open another, to compare them side by side.
- Each place has its own address, so Back, Forward and links between screens work once the fund file is open. The address never holds a name or an amount.

## Controls

### Buttons

One main button per screen. Every label is a verb. A button that is off says why.

| Button | Where | What it does | Off when |
|---|---|---|---|
| Decide 3 fees | Quarter | Opens Decisions at the largest | Never. Becomes Sign off at zero |
| Record decision | Fee, Decisions | Saves the choice, reason and name. Above the limit it then waits for a second name | No choice or no reason |
| Add second name | Fee, Decisions | Another person agrees above the limit | The name is the same as the first |
| Dispute, Ask the administrator, Accept as billed | Fee, selected rows | The three decisions the app already has. Above the limit each one waits for a second name, whether you decide one fee or twenty | Signed quarter |
| Mark as sent | Message | Keeps the text as sent, the date, and later the answer and its reference | No message |
| Mark as settled | Fee, Decisions | Records the refund or extra charge that put a mistake right: amount, date, and the bill or payment. Anything left stays open | Nothing is owed |
| Undo | Message after an action | Adds a reversing line to the record | After sign-off |
| Assign | Fee, selected rows | Names who will decide | Signed quarter |
| Add note | Any row | Keeps a note with name and time | Signed quarter |
| Save view | Fees | Keeps filters, order, grouping and columns under a name | Nothing has changed |
| Clear all | Filter row | Removes every filter | No filters |
| Copy | Any figure, row, table or chart | Exact cents, ready for Excel | – |
| Export | Fees, any table | Excel with formulas, CSV, or print | No rows shown |
| Expand, Show as table | Every chart | Full page, or the numbers behind it | – |
| Load a corrected bill | Bill menu, Sign-off | Starts version 2 and compares it with version 1 | – |
| Use this file | Load a bill | Accepts the whole file | Any row is unread, or rows do not add up to the total |
| Confirm term | Fund | Ties a term to a document and page | No document or page |
| Save as terms version 3 | Fund | Starts a new version. Old quarters keep theirs | A changed term is not confirmed |
| Sign Q3 2026 | Sign-off | Locks the quarter | Anything is undecided, unknown or unsaved |
| Reopen | Signed quarter | Starts a new version. Needs a reason | – |
| Start Q4 2026 | Signed quarter | Carries terms and unused credits into the next quarter. The app has this today | The quarter is not signed |
| Open to read only | Opening a file | For auditors. Everything opens, nothing can change | – |
| Save a full copy | Fund menu | The fund file with the original bills inside. Opening it on any computer brings everything back | – |
| Save the audit file | Record, Reports | One ZIP for an auditor, readable without Caliper | – |

### Dropdowns

Every list longer than eight has search. Every filter list shows the number of fees and the money beside each choice.

| Dropdown | Choices | Pick several | Starts at |
|---|---|---|---|
| Fund | All funds, then each open fund file | No | Last used |
| Quarter | Each quarter, with its state | No | Newest |
| Bill version | Each version, then Load a corrected bill | No | Newest |
| Terms version | Each version, with name and date | No | The one that applied |
| Compare with | Nothing, last quarter, same quarter last year, earlier bill | No | Nothing |
| View | All, To decide, Open questions, Rounding, Matches, Credits, Corrections owed, then your own | No | All, largest difference first |
| Result | Billed too much, Billed too little, Open question, Rounding, Matches, Missing from the bill, Billed twice, Not in the fund, Not known | Yes | All |
| Line type | Management fee, credit, capital call, distribution, distribution that can be called back, late-investor amount, late-investor interest | Yes | Management fee and credit |
| Cause | Every cause found, Several causes fit, Cause not identified | Yes | All |
| Investor | All investors | Yes | All |
| Investor type | The types in the fund | Yes | All |
| Terms that differ | Discount, Own rate, Excused investment, Exempt, Waiver, Credit brought forward | Yes | All |
| Decision | Not decided, Disputed, Asked, Accepted, Needs a second name | Yes | All |
| Assigned to, Decided by | Names in the file | Yes | All |
| Group by | None, Result, Cause, Investor type, Decision, Assigned to. Then a second level | Two | None |
| Columns | 39 columns in seven groups, plus five ready-made sets | Yes | Check |
| Theme | Match this computer, plus six themes | No | Match |
| Layout | Side menu, Top menu, Focus | No | Side menu |
| Row height | Compact, Standard, Roomy | No | Standard |
| Figures | To the cent, Whole, Thousands | No | To the cent |
| Dates | 15 Aug 2026, Aug 15, 2026, or 2026-08-15 | No | Match this computer |
| Split by (charts) | Investor, Cause, Investor type, Term | No | Investor |
| Show as (charts) | The forms that fit that chart, always including Table | No | Best form |
| Measure (charts) | Amount, share of the fee, share of commitment | No | Amount |
| Reason | Agreed with the administrator, Side letter applies, Below our limit, Other. All can be edited | No | Empty |
| Row menu | Open, Working, See in the bill, Show only this, Hide this, Copy value, Copy row, Add note, Assign | – | – |
| Column menu | Sort up, Sort down, Filter, Group by this, Pin left, Pin right, Fit width, Hide, What is this? | – | – |
| Report | Eight reports, then your packs | Yes, in a pack | Quarter review |
| Export | Excel with formulas, CSV, Copy, Print | No | Excel |

Dropdowns for the fund's terms use the engine's own choices. A choice the engine cannot check is shown, marked "Not checked by Caliper yet", so nobody picks it by mistake.

| Term | Checked | Shown, not checked yet |
|---|---|---|
| Fee is charged on | Commitments, invested capital | Net invested capital, net asset value |
| Billing | After the period | In advance |
| Step-down | None, end of investment period, commitment expiry, successor fund | – |
| Days | Actual/365, actual/360, actual/actual, 30/360, a quarter each time | – |
| Bill shows fees | After credits, or before credits with the credits on their own lines | – |
| Splitting credits and waivers | Half up for each investor, or spread so the total is exact. Fees themselves always round half up | – |
| Company income | Transaction, monitoring, deferred interest, directors', break-up, excess organisation cost, placement, other | – |
| Investment changes | Purchase, sale, write-down | Whether a write-down means the whole company is lost. That is a person's judgement |
| Excused investment | Fee base reduced, or shared among the others | – |

### Filters

| Kind | Works like this |
|---|---|
| List | Search, tick several, select all or none, "only this". Count and money beside each. "Not known" is always listed |
| Amount | At least, at most, between. Quick picks: over the rounding limit, over $1,000, over your approval limit. "Ignore direction" treats too much and too little alike |
| Share | Same, as a percentage of the correct fee |
| Date | Quarter, month, between two days |
| Text | Contains, starts with, is exactly |
| Yes or no | Has a discount, has an excused investment, has a note |

- Filters combine with "and". Choices inside one filter combine with "or".
- Each filter is a chip above the table. Press it to change it, or its cross to remove it.
- Table, chart, totals and export always use the same filters.
- Totals name what is hidden: "3 of 12 fees shown. 9 hidden: $959,383.52 billed."
- No result is an answer: "No fees match. Remove Cause to see 3."

### Table

| Feature | Detail |
|---|---|
| Investor columns | Investor, type, commitment, terms that differ |
| Fee columns | Charged on, rate before the step-down, rate after, rate paid, days, fee before discount |
| Discount columns | Discount, discount amount, excused investment |
| Credit columns | Brought forward, earned, used, carried forward, waiver, earlier correction |
| Check columns | Line type, billed, correct, difference, gap, share, result, cause, bill cell, clause |
| Decision columns | Decision, reason, decided by, second name, assigned to, note |
| Compare columns | Last quarter, change, earlier bill, change from earlier bill |
| Ready-made sets | Check, Before and after discounts, Credits, Against last quarter, Against earlier bill |
| Columns | Show, hide, drag to move, drag to resize, pin to either side, reset |
| Sort | Press a heading. Hold Shift for a second and third level |
| Group | Two levels, with count and subtotal. A group of one is not shown as a group |
| Heading marks | A thin bar under Result and Decision shows the mix at a glance |
| Rows | 32, 40 or 48 pixels. At 32, about 20 fees fit a laptop screen, against 12 in the mockup |
| Select | Tick, Shift for a range, or "Select all 138 that match" |
| Totals | Always in view: shown, selected, whole bill, left out |
| Several at once | Dispute, ask, assign, note, export. A reason is needed once and saved on each |
| Copy | Ctrl C gives exact cents, even when the screen shows thousands |
| Large lists | Only visible rows are drawn, so thousands of rows stay smooth |
| Changed values | A cell that has just changed is tinted for two seconds |

### Keys

| Key | Does |
|---|---|
| Ctrl K | Find anything or run any action |
| / | Search this table |
| Up, Down | Next fee |
| Enter, Esc | Open, close |
| Space | Select |
| D, A, B | Dispute, ask the administrator, accept as billed |
| G | Group by |
| F | Add a filter |
| [ and ] | Previous and next quarter |
| Ctrl C | Copy the selection |
| Ctrl Z | Undo |
| ? | Show all keys |

Single-letter keys work only when no box is being typed in, and can be turned off.

### States

Every control is drawn in ten states: normal, hover, focus, pressed, selected, off, working, error, read-only and not known.

| Moment | What shows |
|---|---|
| Working | The old figures stay, with a thin moving line above them. No grey blocks |
| Nothing yet | One sentence and one button |
| No match | Which filter to remove, and what comes back |
| Partly checked | The row is hatched and says "Not known". Totals say what is left out |
| Cannot be checked | The clause that stops it, and whether it stops one investor or the fund |
| Signed | Everything is readable, nothing can be changed, and Reopen is the only way |
| Broken log | A red bar on every screen, naming the first line that does not fit |
| Unsaved | A count beside Saved. Closing asks first |

## Charts

Each chart answers one question. Each one has hover and keyboard details, a table behind it, and filters the fees when pressed.

<!-- figure: charts -->

| Question | Chart | Data |
|---|---|---|
| Why is this fee wrong? | The gap, day by day | New: the fee for each day. Today the engine returns one figure for each part of the quarter |
| Which rule was missed? | Rule test | Ready in the engine, needs opening up |
| What makes up the difference? | Bars either side of zero, by investor, cause, type or term | Ready |
| How much of the bill is settled? | Two bars: by money and by number of fees | Ready |
| Is the fee moving as it should? | Quarter by quarter, billed against correct | New: figures kept with each signed quarter. Older quarters are recalculated, or shown as not known |
| Why did it change since last quarter? | Steps from one quarter to the next: days, rate, base, discounts, credits | New calculation |
| Are credits being used? | Brought forward, earned, used, carried forward | Ready |
| What is the fee charged on? | Fee base by day, with purchases, sales and write-downs marked | New: base by day |
| Who pays a different rate? | Each investor, by commitment and rate | Ready |
| Did the corrected bill fix it? | First bill against second, marked fixed, worse or not asked for | Comparison ready. The marks are new: they need the decisions on the first bill |
| Which funds need me? | Funds by quarter | New: several funds |
| Which mistakes come back? | Causes by quarter and administrator | New: administrator, several quarters |

Rules for all of them:

- One scale per chart. Never two.
- Three colours carry meaning: billed too much, billed too little, open question. Everything that agrees is grey.
- An estimate or a draft is outlined, never solid.
- Something not known is a gap with a label, never a zero.
- No pies, dials, 3D, or shaded decoration.
- Any chart can be copied as a picture, copied as numbers, or opened full page.

## Reports

<!-- figure: report -->

| Report | For | Holds |
|---|---|---|
| Quarter review | CFO, board | Result, balance line, difference chart, decisions with reasons, open questions, names |
| Investor statement | One investor | Their fee, working, discount, credits, change since last quarter |
| All statements | Every investor | One PDF each, in one ZIP. Each is checked for any other investor's name before it is saved |
| Correction list | Administrator | Row, billed, correct, change, cause, clause. Excel and PDF, with the message |
| Accepted differences | CFO, auditor | Every difference left as billed, with who, why and the total |
| Credits | CFO, auditor | Brought forward, earned, used, carried forward, by investor. The administrator's opening figure sits beside ours |
| Corrected bill check | Controller | Fixed, still wrong, changed without being asked, and corrections still owed |
| Audit file | Auditor | Original bill, terms and pages, all workings, every rule tested including those that failed, decisions, full record, fingerprints, engine version |

A lifetime fee forecast exists in the Python version only. It is not in these steps.

**Options on every report:** letterhead and logo, contents and order, chart on or off, working on or off, compare with, figures, page size (A4 or US Letter), paper or screen colours.

**Packs:** choose reports, set the order, save as a pack such as "Q3 board pack". Next quarter, one press makes it again.

**Rules:** every page says Draft until the quarter is signed. Every page has fund, period, bill version, terms version and time. Figures come from the same source as the screen. All pages work in black and white. Exports treat any cell starting with =, +, - or @ as text, so a spreadsheet cannot run it.

## Look

### Type and size

| Use | Font | Size |
|---|---|---|
| One key figure per screen | Instrument Sans, semibold | 40 |
| Screen title | Instrument Sans, semibold | 20 |
| Section title | Instrument Sans, semibold | 16 |
| Reading text | Instrument Sans | 14 |
| Tables and controls | Instrument Sans, figures aligned | 13 |
| Chart labels | Instrument Sans | 12 |
| Words from the agreement | Source Serif 4 | 15 |

Seven sizes for the whole product. The mockups use up to ten on one screen. Both fonts are open licence and ship inside the app.

Spacing is 4, 8, 12, 16, 24, 32 or 48. Corners are 4 for controls, 6 for panels and 10 for dialogs. Controls are 28, 32 or 40 high, and 44 on touch screens. Nothing pressable is under 24 by 24, the WCAG 2.2 minimum.

### Themes

Six themes, one rule: too much, too little and open question look the same in every light theme, and mean the same in all six.

| Theme | Feel |
|---|---|
| Ledger | White, ink and navy. The default |
| Graphite | White with a charcoal menu |
| Paper | Warm and soft, for long reading |
| Forest | White with a deep green menu |
| Midnight | Dark, with its own tested colours |
| High contrast | Black on white, for low vision and bright rooms |

Agreement is grey, not green. That removes the red and green clash and leaves colour for what needs you.

### Layouts

| Layout | Best for |
|---|---|
| Side menu | Everyday work |
| Top menu | Wide tables |
| Focus | No menu. The table and one fee, side by side |

Theme, layout, row height, columns, views and chart choices are saved on this computer for each person. They are never part of the signed record. They can be saved as a small file and passed to a colleague.

### Small things that make it feel expensive

- The jaws close on the difference when you open a fee, in 160 milliseconds. Nothing else moves for show, and nothing moves if the computer is set to reduce motion.
- Point at a cause, and every fee with that cause lights up.
- Rest on a row's jaws to see its day chart without opening the fee.
- Every amount has a quiet copy button on hover.
- Tips show the key as well as the name: "Filter, F".
- Opening a fund says where you stopped: "Back to LP-11".
- When the last fee is decided, the balance line closes and says what was settled and what was accepted.

## System design

### What it must do

| Need | Limit used for design |
|---|---|
| Size | 20 funds, 150 investors and 60 investments each, 40 quarters. An assumption, to check with the first users |
| Speed | Any press answers in 100 ms. A fund file opens in 1 second |
| Exactness | Whole cents or exact fractions everywhere. Ordinary numbers only to place marks on a chart |
| Privacy | No connection to any other computer. Tested, not promised |
| Record | Every change has who, when, before and after. Typed names stay marked "Identity: not verified" |
| Access | WCAG 2.2 AA |
| Upkeep | One small team. As few parts as possible |

### How it fits together

<!-- figure: system -->

```
Bill, agreement, side letters        Fund file (.caliper.json)
            |                               ^        |
            v                               | saves  | opens
      Intake: read, match,                  |        v
      accept whole or refuse  ----->  Record: versions, decisions, unbroken log
                                            |
                                            v
                              Check, in the background
                              (the engine: expected fee, comparison, rule tests)
                                            |
                                            v
                              One list of fees, exact cents
                              one function: filter, sort, group, total
                                            |
             +-------------+----------------+-------------+-------------+
             v             v                v             v             v
           Table         Charts          Fee panel      Reports       Export

Personal settings (theme, columns, views) feed the screens only. They are never in the record.
Everything above runs on this computer.
```

### Main parts

| Part | Job | State today |
|---|---|---|
| Engine, `packages/engine` | Expected fee, comparison, causes | Exists. Opens up its rule tests, gains the new tests below |
| Check worker | Runs the engine away from the screen | New |
| Row model | One list used by table, charts, reports and export | New |
| Record, `ledger.ts` | Fund file and unbroken log | Exists. Moves to file version 3 |
| Settings | Theme, layout, columns, views | New. This computer only |
| Table | Filters, views, selection, keys | New |
| Charts | Twelve charts on shared scales, tips and tables | New |
| Intake | Read, match columns, refuse if not whole | Reader exists. Matching is new |
| Reports | Pages, packs, ZIP | One printed record exists |

`App.tsx` is nearly 1,500 lines today. It is split by screen as each screen is rebuilt.

### The two contracts

```ts
// Screen to check worker, and back. Cents are bigint, so nothing is rounded on the way.
type CheckRequest = { id: number; terms: FeeTermSheetInput; bill: NoticeLineItemInput[] };
type CheckReply =
  | { id: number; ok: true; report: NoticeVerificationReport; tests: RuleTest[] }
  | { id: number; ok: false; reason: string };
type RuleTest = { partnerId: string; codes: string[]; feeCents: bigint; missCents: bigint; parts: FeePart[] };

// The only place that filters, sorts, groups and adds up.
function selectFees(fees: FeeRow[], view: ViewState): { rows: FeeRow[]; groups: Group[]; totals: Totals; leftOut: Totals };
```

A reply with an old `id` is thrown away, so a slow check can never overwrite a newer one.

### The balance line

Every screen, report and export ends in the same sum:

Correct + billed too much − billed too little − missing from the bill ± rounding + not settled = billed.

For the sample, where nobody is missing: 1,458,357.54 + 138,630.14 − 1,921.92 − 0.05 + 219,287.67 = 1,814,353.38. A test recalculates it on every screen. If it ever fails, the screen says so and sign-off is blocked. Fees, credits and capital calls each get their own line. They are never added into one total.

### What the file must learn to hold

| New | Why |
|---|---|
| Decisions for each quarter and each bill version | Fixes the fault found above |
| Original bill, with its fingerprint | Proof of what was received. The record covers the fingerprint, not the whole file, so saving stays fast |
| Source cell for each amount | The last step of the drill path. The engine's input has a field for it, but the result drops it today |
| When a message was sent, and the answer | Shows that the administrator was told |
| Rounding limits | Fixed at $0.05 for each investor and $0.50 for the fund today |
| This fund's share of each company's income | Today a note asks the person to enter only the fund's share. Keeping the share lets an auditor check it |
| Open question for each investor, with its readings | LP-11. Today one open clause stops the whole fund |
| Assigned to, notes | Teams |
| Investor type | Filters and grouping |
| Administrator, with its column layout | Match a file once, reuse every quarter |
| Date notices go out | Days left |
| Results and engine version on each sign-off | Today a sign-off keeps only the name, time, and terms and bill versions. After an update, a signed quarter must still show what was signed |
| Corrections owed, and what settled each | A refund or extra charge stays open until a later bill or payment settles it |
| Letterhead | Reports |

Version 2 files open and are upgraded in memory, and the record says so. The old file is not touched until the person saves.

### What the engine must learn first

| Gap | Fix | Step |
|---|---|---|
| Rule tests are internal | Export them with each miss, and the working per part | 1 |
| Excused investment left in | New test | 2 |
| Wrong discount, such as 10% for 5% | New test: work back to the discount that fits, and accept only a round one | 2 |
| Two mistakes at once | Test pairs, only for a fee that no single rule explains, and in the background. Use today's rounding limit, and show the miss when it is not exact. If several pairs fit, say so and name none | 2 |
| An open question for one investor | Run the check once per reading. Show the range | 2 |
| Why the fee changed | Change one term at a time in a fixed order, and show that order | 3 |
| Fee for each day | Return the base and fee for every day. Today it returns one base for each part of the quarter | 1 |

Every new test is written in Python and TypeScript, and the two are compared on random cases as they are now. Expected amounts in `tests/test_known_defects.py` are not changed.

### When something goes wrong

| Problem | What happens |
|---|---|
| File is partly unreadable | Nothing is used. Each bad cell is named |
| Rows do not add up to the total | Nothing is used. Both sums are shown |
| A date or amount can be read two ways | Caliper asks once and keeps the answer for that administrator. It never guesses |
| Term cannot be checked | The reason is shown. The fee is "Not known" |
| Check stops part-way | The last complete result stays, marked out of date, with Run again |
| Save fails | The change count stays, and closing asks first |
| Log does not fit together | Sign-off is blocked and the first bad line is named |
| An update gives a different answer for a signed quarter | The signed figure stays. Both are shown, each with its engine version |
| Something breaks | The last saved work is safe. You can save a problem report with no names or amounts in it, and choose whether to send it |
| Two windows open the same file | In one browser, the second opens read-only. Two computers cannot see each other: opening both files later shows where their records split |

### Security

- The page keeps its rule of no outside connections. The test that proves it reads only the top folder of the source today. Before any code moves, step 1 makes it read every folder, the engine and the finished build.
- Libraries are bundled and pinned. Fonts are bundled.
- Showing a PDF beside a term (step 5) needs one narrow change to the page's rules: it may show a file you opened, inside a frame. It still cannot connect anywhere.
- Reading documents with an outside AI service cannot live inside this app without breaking the rule. If you still want it, it should be a separate, clearly labelled helper that hands back a file for a person to confirm.
- Typed names are recorded, not proven. Proven sign-in must contact Microsoft or Google, so it breaks the rule too. It would be a separate, visible step outside the offline app, and it is not in these six steps. The design is in `docs/proven-identity-design.md`.

### Tests

| Test | Catches |
|---|---|
| Every amount on every screen equals the engine | Wrong or stale figures |
| Export equals the screen | Hidden rows, lost cents |
| Two engines agree on random cases | Calculation errors. Exists today |
| Pictures of each screen in six themes and three widths | Layout breaks |
| Every task by keyboard | Unreachable controls |
| Contrast and colour-blind check for each theme | Unreadable colour |
| No outside connection: every folder, the engine and the build | Privacy breaks |
| A signed quarter still shows its decisions after the next one, and its figures after an update | Changed records |
| A full copy brings every quarter back on another computer | Lost work |
| First load under 250 kB compressed (115 kB today) | Slow opening |

### Choices and what they cost

| Choice | Instead of | Why | Cost |
|---|---|---|---|
| Table logic from TanStack Table (MIT licence) | A paid grid, or our own | Sorting, grouping, pinning and column state are solved problems. We draw it ourselves | One dependency. Exact cents need our own sort and totals |
| Menus, lists and dialogs from React Aria (Apache 2.0) | Our own | Keyboard and screen-reader behaviour is hard to get right | Size. Tested first; dropped if it breaks the 250 kB limit |
| Our own charts | A chart library | The day chart and rule test are special to Caliper. All must print and match to the cent | We maintain about a dozen small drawings |
| Excel and ZIP files written by our own code | A library | The app already reads .xls and .xlsx without one | A small writer to keep, tested by opening its files in Excel |
| One file per fund | A shared database | Keeps data on the computer. A firm can store it where it likes | Two people cannot work on one fund at the same time |
| PDF through the browser's print, then a PDF writer for the ZIP | A PDF service | Nothing leaves the computer | The writer adds size, so it loads only when used |
| Designing in the app | More mockups | The mockups drifted from the engine: two answers and seven amounts | Early screens look less finished for longer |

### What to look at again later

- More than 500 investors in a fund, or files above 10 MB. A 40-quarter file with 150 investors is 2.5 MB, and recording one action in it takes 225 ms. Step 1 makes that faster by comparing only what changed.
- Two people deciding at the same time. That needs a server, and changes the promise that data stays on one computer.
- Fees charged on net asset value.
- An export in the ILPA fee template. It needs ILPA's written permission.
- How firms install it. Today it starts with a developer command. Before the first outside user it needs a one-press start. Step 6 settles whether that is a web page or a desktop app.

## Six steps

Each step ends with something you can use, and with its tests passing.

| Step | What you get | Finished when |
|---|---|---|
| 1. One fee, all the way down | First, the decisions fault fixed, with file version 3. Then the new look, six themes and three layouts. The Fees table with the filters, views, columns and keys that one quarter needs. The fee panel with day chart, rule test, working and bill cell. The balance line. Table export. | A signed quarter keeps its decisions. 150 investors stay smooth. LP-02 goes from total to bill cell in three presses. Export matches the screen. |
| 2. Decide | The queue, priced choices, reasons, second name, several at once, messages kept as sent. Pairs of mistakes. Open questions with both readings. | LP-07 shows both mistakes. LP-11 shows 219,287.67 and 208,323.28. Nothing above the limit can be signed without a second name. |
| 3. See the quarter | The Quarter page and the remaining single-fund charts, including credits and why the fee changed. Investor list and pages. | Every chart filters the table, has a table behind it, and works by keyboard. |
| 4. Sign and report | Sign-off page, eight reports, packs, statements in one ZIP, audit file, full copy. Corrections owed, tracked until settled. | 150 statements in one action, none naming another investor. An outside reader can repeat one fee from the audit file alone. A refund stays open until a bill or payment settles it. |
| 5. Get data in | Match an administrator's columns once and reuse them. Paste from Excel. Document beside the term. | A second quarter from the same administrator loads without matching again. |
| 6. Every fund | All funds, fund switcher, mistakes that come back, one-press start. | 20 funds open together. A new user starts it without help. |

Steps 1 and 2 are where people will decide whether they love it. If only two get built, build those.

## What I will assume unless you say otherwise

| Assumption | Why |
|---|---|
| A second typed name is required above the limit | Already how the app works. Until you set a limit, every difference needs one. When the difference is not known, the whole billed amount counts |
| Agreement is grey, not green | Fixes the colour-blind clash |
| The agent team goes | You decided fixed rules do the work. "How it was checked" shows the same steps honestly |
| Three open-source libraries are allowed | The app has only React today. Table logic and menus come in step 1, a PDF writer in step 4. Each is tested for size and privacy first |
| No more static mockups | They drifted from the engine |
| Old screens stay until the new one passes its tests | Nothing breaks on the way |

**Needed from you later, not now:** two or three real bills with names removed (step 5), Microsoft or Google for proven sign-in, and a lawyer's view of the sign-off wording (step 4).

## Sources

- Row heights of 32, 40 and 48 match [IBM Carbon's small, medium and large table rows](https://carbondesignsystem.com/components/data-table/style).
- The 24 by 24 minimum is [WCAG 2.2, target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html).
- Column panels, filter panels and saved table state are standard in [AG Grid](https://www.ag-grid.com/javascript-data-grid/tool-panel-columns.md), a widely used business grid.
- Keeping the preparer and the approver apart is standard in close software such as [BlackLine](https://www.blackline.com/blog/improve-automate-your-account-reconciliation-process/).
- Fee offsets are where regulators look: a [2025 SEC case against a private equity adviser](https://www.stblaw.com/sec-charges-private-equity-adviser-for-management-fee-offset-practices-inconsistent-with-governing-documents/) was about offsets, the part the mockups leave out.
- Scores by Claude Opus 5.6 and Antigravity (`gemini-4-neon-high`). Antigravity also reviewed this plan against the code. Its points were checked, and the decisions fault is its find. Grok was asked and could not run: its quota is used up.
