const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events } = require("discord.js");
const http = require("node:http");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const AGNES_API_KEY = process.env.AGNES_API_KEY;
const PORT = Number(process.env.PORT || 10000);
const AGNES_BASE = "https://apihub.agnes-ai.com";
const MODEL = "agnes-video-2.5-flash"; // 720P fast model; availability/pricing can change

const commands = [
  new SlashCommandBuilder().setName("video").setDescription("文章からAI動画を生成")
    .addStringOption(o => o.setName("prompt").setDescription("作りたい動画の内容").setRequired(true).setMaxLength(1500))
    .addStringOption(o => o.setName("seconds").setDescription("動画の長さ（4〜12秒）").setRequired(false)
      .addChoices({name:"5秒",value:"5"},{name:"8秒",value:"8"},{name:"10秒",value:"10"})),
  new SlashCommandBuilder().setName("image").setDescription("写真からAI動画を生成")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい写真").setRequired(true))
    .addStringOption(o => o.setName("prompt").setDescription("写真に付けたい動き").setRequired(true).setMaxLength(1000))
    .addStringOption(o => o.setName("seconds").setDescription("動画の長さ").setRequired(false)
      .addChoices({name:"5秒",value:"5"},{name:"8秒",value:"8"},{name:"10秒",value:"10"})),
  new SlashCommandBuilder().setName("status").setDescription("Botの状態を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(x => x.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function agnesRequest(path, options = {}) {
  const response = await fetch(AGNES_BASE + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + AGNES_API_KEY,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(60000),
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = { message: raw.slice(0, 500) }; }
  if (!response.ok) {
    const message = data?.message || data?.error?.message || data?.error || ("HTTP " + response.status);
    throw new Error(String(message).slice(0, 500));
  }
  return data;
}

async function generateVideo({ prompt, seconds, imageData }) {
  const payload = {
    model: MODEL,
    prompt,
    mode: imageData ? "img2video" : "text",
    seconds: String(seconds || "5"),
    size: "720P",
    aspect_ratio: "16:9",
    n: 1,
  };
  if (imageData) payload.first_frame = imageData;

  const created = await agnesRequest("/v1/videos", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  const videoId = created.video_id || created.id;
  if (!videoId) throw new Error("生成タスクIDを取得できませんでした。");
  for (let attempt = 0; attempt < 60; attempt++) {
    await sleep(10000);
    const result = await agnesRequest(
      "/agnesapi?video_id=" + encodeURIComponent(videoId) + "&model_name=" + encodeURIComponent(MODEL),
      { method: "GET", headers: { "Content-Type": "application/json" } }
    );
    if (result.status === "completed" && result.url) return result.url;
    if (result.status === "failed") throw new Error(result.message || "動画生成に失敗しました。");
  }
  throw new Error("生成に時間がかかっています。少し待ってから /status でBotの状態を確認してください。");
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "help") {
    return interaction.reply({ ephemeral: true, content:
      "**AI動画Bot**\n/video prompt:動画の内容 — 文章から動画を生成\n/image photo:写真 prompt:動き — 写真から動画を生成\n/status — Botと生成エンジンの設定状態\n\n動画生成にはAgnes AIのAPIキー設定が必要です。キーはDiscordに投稿しないでください。" });
  }
  if (interaction.commandName === "status") {
    return interaction.reply({ ephemeral: true, content:
      "Discord Bot: " + (client.isReady() ? "オンライン ✅" : "起動中") +
      "\n動画エンジン: " + (AGNES_API_KEY ? "APIキー設定済み" : "APIキー未設定") +
      "\nモデル: " + MODEL + "（720P）" });
  }
  if (interaction.commandName !== "video" && interaction.commandName !== "image") return;
  if (!AGNES_API_KEY) {
    return interaction.reply({ ephemeral: true, content:
      "動画生成エンジンのAPIキーがまだ設定されていません。Renderの ai-video-discord-bot サービスに AGNES_API_KEY を環境変数として設定してください。キーをDiscordやチャットに貼らないでね。" });
  }

  const isImage = interaction.commandName === "image";
  const prompt = interaction.options.getString("prompt", true);
  const seconds = interaction.options.getString("seconds") || "5";
  let imageData = null;

  if (isImage) {
    const photo = interaction.options.getAttachment("photo", true);
    if (!photo.contentType?.startsWith("image/")) {
      return interaction.reply({ ephemeral: true, content: "画像ファイルを添付してください。" });
    }
    if (photo.size > 8 * 1024 * 1024) {
      return interaction.reply({ ephemeral: true, content: "写真は8MB以下にしてください。" });
    }
    await interaction.deferReply({ ephemeral: true });
    try {
      const imageResponse = await fetch(photo.url, { signal: AbortSignal.timeout(30000) });
      if (!imageResponse.ok) throw new Error("Discordから写真を取得できませんでした。");
      const bytes = Buffer.from(await imageResponse.arrayBuffer());
      const mime = photo.contentType || "image/jpeg";
      imageData = "data:" + mime + ";base64," + bytes.toString("base64");
    } catch (error) {
      return interaction.editReply("写真の読み込みに失敗しました: " + error.message);
    }
  } else {
    await interaction.deferReply({ ephemeral: true });
  }

  try {
    await interaction.editReply("🎬 動画を生成中です。完了まで数分かかる場合があります…");
    const url = await generateVideo({ prompt, seconds, imageData });
    await interaction.editReply("✅ **動画が完成しました！**\n" + url);
  } catch (error) {
    console.error("Video generation failed:", error);
    await interaction.editReply("❌ 動画を生成できませんでした。\n" + error.message + "\n無料枠・モデルの混雑・APIキーの状態を確認してください。");
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ok: true,
      bot: client.isReady(),
      generationEngine: "Agnes AI",
      apiKeyConfigured: Boolean(AGNES_API_KEY),
    }));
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
