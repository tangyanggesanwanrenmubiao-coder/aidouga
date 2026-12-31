const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  Events,
} = require("discord.js");
const http = require("node:http");
const crypto = require("node:crypto");

const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const SCRIMBA_API_KEY = process.env.SCRIMBA_API_KEY;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const PORT = Number(process.env.PORT || 10000);

if (!DISCORD_TOKEN || !SCRIMBA_API_KEY) {
  console.error("Missing DISCORD_TOKEN or SCRIMBA_API_KEY environment variable.");
  process.exit(1);
}

const commands = [
  new SlashCommandBuilder()
    .setName("video")
    .setDescription("文章からナレーション付き解説動画を作る")
    .addStringOption(option =>
      option.setName("prompt")
        .setDescription("動画で説明したい内容")
        .setRequired(true)
        .setMaxLength(12000)
    ),
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Botの使い方を表示する"),
  new SlashCommandBuilder()
    .setName("status")
    .setDescription("Botの稼働状況を確認する"),
].map(command => command.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  console.log("Global slash commands registered.");
}

async function createExplainer(prompt) {
  const response = await fetch("https://scrimba.com/api/v1/explainers", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${SCRIMBA_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.randomUUID(),
    },
    body: JSON.stringify({
      prompt,
      mode: "landscape",
      privacy: "unlisted",
      language: "ja",
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = data?.error?.message || data?.message || `HTTP ${response.status}`;
    if (response.status === 429) {
      throw new Error("無料枠の上限、または同時生成数の上限に達した可能性があります。時間をおいて再試行してください。");
    }
    if (response.status === 401) {
      throw new Error("Scrimba APIキーが正しくありません。RenderのSCRIMBA_API_KEYを確認してください。");
    }
    throw new Error(message);
  }
  return data;
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "help") {
    return interaction.reply({
      ephemeral: true,
      content: [
        "**使い方**",
        "`/video prompt:説明したい内容`",
        "",
        "文章からナレーション付きの解説動画を作り、視聴リンクを返します。",
        "無料アカウントは合計5本までです。毎月リセットではありません。",
        "無料プランではMP4ダウンロードはできません。",
      ].join("\n"),
    });
  }

  if (interaction.commandName === "status") {
    return interaction.reply({
      ephemeral: true,
      content: `✅ Bot稼働中\nPing: ${client.ws.ping}ms`,
    });
  }

  if (interaction.commandName === "video") {
    const prompt = interaction.options.getString("prompt", true);
    await interaction.deferReply();

    try {
      const result = await createExplainer(prompt);
      const url = result.url;
      if (!url) throw new Error("動画ページのURLがAPIから返されませんでした。");
      await interaction.editReply([
        "🎬 **解説動画の作成を開始しました！**",
        `視聴リンク：${url}`,
        "",
        "Scrimbaで生成が進みます。無料プランではMP4ファイルの直接添付・ダウンロードはできません。",
      ].join("\n"));
    } catch (error) {
      console.error("Video generation error:", error);
      await interaction.editReply(`❌ 作成できませんでした：${error.message}`);
    }
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, bot: client.isReady() }));
  }
  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => console.log(`Health server listening on ${PORT}`));

(async () => {
  await registerCommands();
  await client.login(DISCORD_TOKEN);
})().catch(error => {
  console.error("Startup failed:", error);
  process.exit(1);
});

process.on("SIGTERM", () => {
  client.destroy();
  server.close(() => process.exit(0));
});
