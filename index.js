const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events } = require("discord.js");
const http = require("node:http");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const PORT = Number(process.env.PORT || 10000);

// This bot intentionally has no third-party video API key integration.
// Real AI video inference requires a compatible local/hosted GPU runtime.
const commands = [
  new SlashCommandBuilder()
    .setName("video")
    .setDescription("文章から動画を作る（AIエンジン準備中）")
    .addStringOption(o => o.setName("prompt").setDescription("作りたい動画の内容").setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder()
    .setName("image")
    .setDescription("写真から動画を作る（AIエンジン準備中）")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい写真").setRequired(true)),
  new SlashCommandBuilder().setName("status").setDescription("Botの状態を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(c => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "help") {
    return interaction.reply({
      ephemeral: true,
      content: "**AI動画Bot**\n/video prompt:動画の内容 — 文章から動画を作る\n/image photo:写真 — 写真から動画を作る\n/status — Botの状態\n\n現在、Discord Bot本体はオンラインにできますが、AI動画エンジンは未接続です。外部動画APIキーは使用しません。"
    });
  }

  if (interaction.commandName === "status") {
    return interaction.reply({
      ephemeral: true,
      content: "Discord Bot: " + (client.isReady() ? "オンライン ✅" : "起動中") +
        "\n動画エンジン: 未接続" +
        "\n外部APIキー: 不使用" +
        "\nGPU実行環境: 未設定"
    });
  }

  if (interaction.commandName === "video" || interaction.commandName === "image") {
    return interaction.reply({
      ephemeral: true,
      content: "⚠️ Botは正常に動いていますが、AI動画エンジンはまだ接続されていません。APIキーなしで本物のAI動画を生成するには、ComfyUIなどのオープンソースモデルを動かすGPU環境が必要です。このBotは外部動画APIを呼び出したり、生成したふりをしたりしません。"
    });
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ok: true,
      bot: client.isReady(),
      generationEngine: "not-connected",
      externalVideoApi: false
    }));
  }
  res.writeHead(404);
  res.end("Not found");
});

server.listen(PORT, "0.0.0.0", () => console.log("Health server listening on " + PORT));

(async () => {
  if (!TOKEN) {
    console.error("DISCORD_TOKEN is not set; health server remains available.");
    return;
  }
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  await client.login(TOKEN);
})().catch(err => console.error("Discord startup failed:", err));

process.on("SIGTERM", () => {
  client.destroy();
  server.close(() => process.exit(0));
});
