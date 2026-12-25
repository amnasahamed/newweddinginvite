# Vowvel interaction review

The eighteen implemented choices solve a specific problem during browsing, editing or publishing. The ranking reflects likely benefit and implementation risk. It is a design judgment, without measured conversion data.

## Built

| # | Interaction | User benefit | Trade-off and decision |
|---|---|---|---|
| 1 | Undo a schedule deletion in place | Restores the exact event, including its position, without retyping | A small inline notice occupies space. It stays until dismissed, restored or the schedule is replaced or reloaded. |
| 2 | Clipboard success and manual fallback | Tells people whether a preview or published link actually copied | Clipboard permissions vary. On failure the URL stays selectable and the dialog stays open. |
| 3 | Checkout error focus | Takes the user straight to the invalid email or link and associates the explanation with that field | Moving focus while typing would interrupt editing. Only a submission triggers the move. |
| 4 | Updated total cue | Confirms the final price when a coupon or hosting choice changes it | Counting through prices creates ambiguity. Show the final number immediately with a short emphasis and an accessible announcement. |
| 5 | Bring the chosen design into view | Returning to Look on a phone reveals the current thumbnail in the horizontal strip | Automatic scrolling can disorient. Move only the strip and only if the chosen card is outside its viewport. |
| 6 | Save-state transition | Differentiates a pending draft from a completed save | Repeating the announcement on each keystroke is distracting. Keep repeated states quiet and retain errors. |
| 7 | Writing limits | Warns before the invitation message, quote or event description reaches its limit | Permanent counters clutter the page. Show the count on focus and announce only near the limit. |
| 8 | Filter result feedback | Makes it clear which designs match and how many remain | Avoid a long stagger or delayed clicks. Update the count and results immediately with a short fade. |
| 9 | Traveling tab underline | Helps the eye follow a switch between editor sections | Only the indicator moves. The fields are usable immediately and each tab retains its scroll position. |
| 10 | FAQ expansion | Keeps the selected question visually connected to its answer | Support varies. Use native disclosure controls and enhance only where the browser supports sizing transitions. |
| 11 | Warn on exit | Protects a failed device save or unpublished corrections | Request the browser warning only while at risk. Flush a pending draft when the page goes into the background. Mobile browsers can suppress prompts. |
| 12 | Undo the last wording preset | Restores previous wording and schedule in Start | Preserve fields edited afterward. Keep the entire newer schedule if the user changed it. Undo lasts until another preset or project is loaded. |
| 13 | Compare import suggestions | Shows existing values and events alongside suggested replacements | Hide current values to shorten the review. Existing details still start unchecked. |
| 14 | Recently viewed designs | Revisit up to five choices from Look | Keep IDs in the current tab session only. Autoplay does not populate the list. |
| 15 | Jump to a missing detail | Opens nested fields and moves focus to the next detail | Address blocking errors first. Label optional fields explicitly and hide the shortcut when complete. |
| 16 | Seek through music | Audition a section and resume after pausing | Only available after the track duration is known. Stop resets playback. Seeking does not edit the file. |
| 17 | Indicate scroll position | Shows how much more of the editor or checkout remains | Hide the indicator when the content fits. |
| 19 | Reorder events | Drag by the grip with edge scrolling, or use the move buttons | Reserve touch dragging for the handle so the rest of the event can scroll. Commit on release. |

## Other candidates

| # | Candidate | Value | Why wait or skip |
|---|---|---|---|
| 18 | Swipe between editor tabs | Faster for experienced users | Conflicts with design scrolling, text selection and browser back gestures. |
| 20 | Hover to play a design | Might simplify browsing | Extra downloads and surprise motion outweigh the benefit on the collection page. |
| 21 | Animated progress ring for the six details | Shows progress | Could imply that optional venue and time fields are required to pay. |
| 22 | Countdown to a coupon expiry | Relevant for a genuine deadline | Skip without a verified expiry. Avoid pressure during checkout. |
| 23 | Vibrate after a successful save | Tactile confirmation | Repeated feedback during typing is intrusive and device support varies. |
| 24 | Shake invalid fields | Draws attention | Focus, an outline and explanatory text communicate the fix with less distraction. |
| 25 | Confetti on publication | Celebratory | Would obscure the invitation link and compete with the existing engraved confirmation. |
| 26 | Typewriter animation for names | Adds anticipation | Delays proofreading and interferes with the invitation’s own animation. |
| 27 | Parallax paper and shadow effects | Adds depth | Unnecessary movement and rendering cost on phones. |
| 28 | Automatic section reveals while scrolling | Can pace a long page | Hides content while people skim. Keep the homepage readable on arrival. |
