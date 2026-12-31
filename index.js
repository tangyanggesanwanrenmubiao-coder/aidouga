const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events } = require("discord.js");
const http = require("node:http");
const fs = require("node:fs/promises");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const AI_SERVER_URL = (process.env.AI_SERVER_URL || "").replace(/\/$/, "");
const PORT = Number(process.env.PORT || 10000);

const commands = [
  new SlashCommandBuilder().setName("video").setDescription("文章からAI動画を生成（自前AIサーバー）")
    .addStringOption(o => o.setName("prompt").setDescription("動画にしたい内容").setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder().setName("image").setDescription("画像からAI動画を生成（自前AIサーバー）")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい画像").setRequired(true))
    .addStringOption(o => o.setName("prompt").setDescription("動きの説明").setRequired(false).setMaxLength(1000)),
  new SlashCommandBuilder().setName("status").setDescription("BotとAIサーバーの状態を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(x => x.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

async function requestAI(path, body) {
  if (!AI_SERVER_URL) throw new Error("AIサーバーがまだ接続されていません。管理者がAI_SERVER_URLを設定してください。");
  const response = await fetch(AI_SERVER_URL + path, { method: "POST", body });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error("AIサーバーエラー: " + response.status + " " + detail.slice(0, 300));
  }
  return Buffer.from(await response.arrayBuffer());
}

client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === "help") {
    return interaction.reply({ ephemeral: true, content:
      "**AI動画Bot**\n/video prompt:動画の内容 — 文章から動画\n/image photo:画像 prompt:動き — 写真から動画\n/status — 接続状態\n\n生成には自前GPUサーバーが必要です。外部AI動画生成サービスのAPIキーは使いません。" });
  }
  if (interaction.commandName === "status") {
    let ai = "未設定";
    if (AI_SERVER_URL) {
      try { const r = await fetch(AI_SERVER_URL + "/health", { signal: AbortSignal.timeout(5000) }); ai = r.ok ? "接続OK" : "応答エラー"; }
      catch { ai = "接続できません"; }
    }
    return interaction.reply({ ephemeral: true, content: "Discord Bot: " + (client.isReady() ? "オンライン" : "起動中") + "\nAI GPUサーバー: " + ai });
  }

  await interaction.deferReply();
  try {
    let video;
    if (interaction.commandName === "video") {
      const form = new FormData();
      form.set("prompt", interaction.options.getString("prompt", true));
      video = await requestAI("/generate/text", form);
    } else if (interaction.commandName === "image") {
      const attachment = interaction.options.getAttachment("photo", true);
      if (!attachment.contentType?.startsWith("image/")) throw new Error("画像ファイルを添付してください。");
      const imageResponse = await fetch(attachment.url);
      if (!imageResponse.ok) throw new Error("添付画像を取得できませんでした。");
      const form = new FormData();
      form.set("image", new Blob([await imageResponse.arrayBuffer()], { type: attachment.contentType }), attachment.name || "image.png");
      form.set("prompt", interaction.options.getString("prompt") || "自然な動き");
      video = await requestAI("/generate/image", form);
    } else return;
    await interaction.editReply({ content: "🎬 動画ができました！", files: [{ attachment: video, name: "ai-video.mp4" }] });
  } catch (error) {
    console.error(error);
    await interaction.editReply("❌ " + error.message);
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, bot: client.isReady(), aiServerConfigured: Boolean(AI_SERVER_URL) }));
  }
  res.writeHead(404); res.end("Not found");
});
server.listen(PORT, "0.0.0.0", () => console.log("Health server listening on " + PORT));

(async () => {
  if (!TOKEN) { console.error("DISCORD_TOKEN is not set; health server remains available."); return; }
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  await client.login(TOKEN);
})().catch(err => { console.error("Discord startup failed:", err); });

process.on("SIGTERM", () => { client.destroy(); server.close(() => process.exit(0)); });
