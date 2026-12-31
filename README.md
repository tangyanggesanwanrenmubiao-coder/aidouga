# Discord AI Video Bot (self-hosted model)

This bot is designed to call a GPU server running an open-source video model locally. It does not use a third-party AI video generation API or vendor API key.

## Commands
- /video prompt:... — text-to-video
- /image photo:... prompt:... — image-to-video
- /status — connection status
- /help — usage

## Render environment variables
- DISCORD_TOKEN — Discord bot token (keep it secret)
- DISCORD_CLIENT_ID — optional; defaults to this app's ID
- AI_SERVER_URL — URL of your own GPU inference server; leave unset until that server is deployed

## Important
The Discord bot is only the interface. Actual video generation requires a separate GPU machine and locally installed open-source model/workflow. Render's web service does not provide the GPU needed for model inference. The bot reports the AI server as disconnected until AI_SERVER_URL is configured.

The bot-to-GPU-server HTTP connection is private infrastructure communication, not a third-party AI generation API. No Scrimba API key is used.
