# TeacherPro v2.14.2

A focused Method Bank release: one shared source of truth for German and English, new German core methods, selected language-teaching routines, corrected pedagogy descriptions, and a leaner schema without unused tags.

## Method Bank

- **101 entries in both languages:** 23 phases, 13 social forms, and 65 methods. German and English now share exactly the same IDs, so switching the app language no longer hides methods.
- **New German core methods:** teacher lecture, guided classroom discussion, student presentation, text work, picture description, political cartoon analysis, mind map, quiz, listening comprehension, class discussion, and feedback round.
- **Selected English routines added:** frontloading vocabulary, sentence stems, purposeful questioning, Notice & Wonder, one-sentence summary, Two Stars and a Wish, co-creating success criteria, all-student response, hot seat, TPR, Reader's Theatre, Claim-Evidence-Reasoning, error analysis, comprehensible input, peer teaching, and tableau.
- **New social forms and PBL phases:** fishbowl, inner-outer circle, plus project launch, sustained inquiry, and public product presentation.
- **German master, English second locale:** both `public/method-bank.de.json` and `public/method-bank.json` are generated from `scripts/method-bank-source.json` with `npm run build:method-bank`.

## Fixed

- Removed the misplaced "Advance Organizer" from the Hook phase title.
- Corrected the Turn-and-Talk summary, which incorrectly described group formation.
- Reworded Snowball, Socratic Seminar, Case Study, and Whip Around to match the actual classroom procedure.
- Aligned the German and English Traffic Light descriptions.
- Fixed the 5E German quotation marks and localized all duration labels (`Multi-Day`, `1 lesson + HW`, and similar).
- Removed the duplicate `method-tableau` entry; there is now one canonical Tableau method.

## Removed

- **Tags:** dropped from the Method Bank schema, search, detail pane, and documentation. They were unused by the AI draft prompt, inconsistent across languages, and added translation drift. Search still covers title, summary, description, and duration.

## Downloads

- **macOS:** universal `.dmg`
- **Windows:** `.msi` or `.exe` installer
- **Linux:** `.deb`, `.rpm` or `.AppImage`
