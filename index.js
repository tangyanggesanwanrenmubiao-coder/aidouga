const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events } = require("discord.js");
const http = require("node:http");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const PORT = Number(process.env.PORT || 10000);
const TEXT_VIDEO_URL = "https://magichour.ai/products/text-to-video";
const IMAGE_VIDEO_URL = "https://magichour.ai/products/image-to-video";

const commands = [
  new SlashCommandBuilder().setName("video").setDescription("文章から動画を作るページを開く")
    .addStringOption(o => o.setName("prompt").setDescription("動画にしたい内容").setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder().setName("image").setDescription("写真から動画を作るページを開く")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい写真").setRequired(true))
    .addStringOption(o => o.setName("prompt").setDescription("写真に付けたい動き").setRequired(false).setMaxLength(1000)),
  new SlashCommandBuilder().setName("status").setDescription("Botのオンライン状態を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(x => x.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === "help") {
    return interaction.reply({ ephemeral: true, content:
      "**AI動画Botの使い方**\n/video prompt:動画にしたい内容 — 文章から動画を作るページを案内\n/image photo:写真 prompt:動き — 写真から動画を作るページを案内\n/status — Botの状態を確認\n\n動画生成はブラウザ上のMagic Hourで行います。Botが写真や文章を自動送信する機能ではありません。" });
  }
  if (interaction.commandName === "status") {
    return interaction.reply({ ephemeral: true, content: "Discord Bot: " + (client.isReady() ? "オンライン ✅" : "起動中") + "\n動画生成: ブラウザの外部サービスを使用（GPUサーバー接続なし）" });
  }
  if (interaction.commandName === "video") {
    const prompt = interaction.options.getString("prompt", true);
    return interaction.reply({ ephemeral: true, content: "🎬 **文章から動画を作成**\n1. 下のページを開く\n2. Prompt欄にこの文章を入力する\n3. Generateを押す\n\n**入力する文章**\n```\n" + prompt + "\n```\n▶ " + TEXT_VIDEO_URL + "\n\n無料枠には回数・長さ・画質などの制限があります。" });
  }
  if (interaction.commandName === "image") {
    const photo = interaction.options.getAttachment("photo", true);
    if (!photo.contentType?.startsWith("image/")) return interaction.reply({ ephemeral: true, content: "画像ファイルを添付してください。" });
    const prompt = interaction.options.getString("prompt") || "自然でなめらかな動き";
    return interaction.reply({ ephemeral: true, content: "🖼️ **写真から動画を作成**\n1. 下のページを開く\n2. Discordに添付した写真をiPhoneに保存する\n3. ページで写真をアップロードする\n4. Motion promptにこの文章を入力してGenerateを押す\n\n**動きの説明**\n```\n" + prompt + "\n```\n▶ " + IMAGE_VIDEO_URL + "\n\n※Botが写真を外部サイトへ自動転送することはありません。" });
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, bot: client.isReady(), generationMode: "browser" }));
  }
  res.writeHead(404); res.end("Not found");
});
server.listen(PORT, "0.0.0.0", () => console.log("Health server listening on " + PORT));

(async () => {
  if (!TOKEN) { console.error("DISCORD_TOKEN is not set; health server remains available."); return; }
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  await client.login(TOKEN);
})().catch(err => console.error("Discord startup failed:", err));

process.on("SIGTERM", () => { client.destroy(); server.close(() => process.exit(0)); });
