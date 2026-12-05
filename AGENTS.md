# Workspace Rules — GPX Builder

## Automatic Change Log (`mem maps notes.txt`)

Whenever you make any code, UI, styling, or configuration change to this application:

1. **Automatically update `mem maps notes.txt`** in the same turn (before finishing your response) without waiting to be asked.
2. **Prepend the new entry at the top of the change log (newest first)** under today's date heading (`DD Mon YYYY`, matching the existing `====` section style). If today's date heading already exists at the top, add the new entry directly beneath it (above earlier entries from the same day), separated from the earlier entry by an 80-character `----` line.
3. Include for every entry, in order:
   - `Prompt:` (or `Prompt 1:`, `Prompt 2:`, ... if multiple prompts triggered the change) placed **directly below the date heading (or `----` entry separator) and directly above the `[HH:MM UTC]` timestamp**, containing the user's verbatim prompt(s) wrapped cleanly and indented by 2 spaces.
   - Timestamp in `[HH:MM UTC]` format (from the current metadata time) and a concise title.
   - `Files   :` listing the modified files.
   - `Details :` with short bullet points describing what changed and how it behaves.
4. Include `mem maps notes.txt` in the commit alongside the code changes.

## Automatic Commit & Push to GitHub

Whenever you make and verify any code, UI, styling, or configuration change to this application (and after updating `mem maps notes.txt`):

1. **Automatically stage, commit, and push to GitHub (`origin main`)** in the same turn without waiting to be asked — unless the user explicitly asks to keep changes local or hold off on pushing.
2. Only stage the modified application files (and `mem maps notes.txt`); never stage or push unrelated untracked personal files or credentials.
