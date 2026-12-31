# Discord AI Video Bot

Discord slash-command bot using the Scrimba Explain API.

## Commands
- `/video prompt:<text>` — creates a narrated explainer page and returns its link.
- `/help` — usage and free-plan notes.
- `/status` — bot status.

## Environment variables
- `DISCORD_TOKEN` — bot token from Discord Developer Portal.
- `SCRIMBA_API_KEY` — API key from Scrimba account settings.
- `DISCORD_CLIENT_ID` — optional; defaults to the application ID supplied when this bot was created.

## Important free-plan limits
Scrimba's free account has five explainers total (not five per month). Free explainers include a watermark; MP4 download is a Pro feature. This bot returns the explainer page URL, not an MP4 attachment.

## Run
`npm install && npm start`
