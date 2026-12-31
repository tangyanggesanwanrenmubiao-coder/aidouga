const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events, AttachmentBuilder } = require("discord.js");
const http = require("node:http");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const AGNES_API_KEY = process.env.AGNES_API_KEY;
const AGNES_ALLOW_GENERATION = process.env.AGNES_ALLOW_GENERATION === "true";
const PORT = Number(process.env.PORT || 10000);

const API_BASE = "https://apihub.agnes-ai.com";
const MODEL = "agnes-video-2.5-flash";
const DURATION_SECONDS = "5";
const MAX_DISCORD_UPLOAD = 8 * 1024 * 1024;

const commands = [
  new SlashCommandBuilder()
    .setName("video")
    .setDescription("文章からAI動画を生成")
    .addStringOption(o => o.setName("prompt").setDescription("作りたい動画の内容").setRequired(true).setMaxLength(1200)),
  new SlashCommandBuilder()
    .setName("image")
    .setDescription("写真からAI動画を生成")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい写真").setRequired(true))
    .addStringOption(o => o.setName("prompt").setDescription("写真に付けたい動き").setRequired(true).setMaxLength(800)),
  new SlashCommandBuilder().setName("status").setDescription("Botと動画生成の状態を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(c => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(path, options = {}) {
  if (!AGNES_API_KEY) throw new Error("Agnes AIのAPIキーがまだ設定されていません。");
  const response = await fetch(API_BASE + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + AGNES_API_KEY,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(60000),
  });
  const raw = await response.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = { message: raw.slice(0, 400) }; }
  if (!response.ok) {
    const msg = data?.error?.message || data?.message || data?.error || ("HTTP " + response.status);
    throw new Error(String(msg).slice(0, 400));
  }
  return data;
}

async function waitForVideo(videoId) {
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const query = new URLSearchParams({ video_id: videoId, model_name: MODEL });
    const job = await api("/agnesapi?" + query.toString());
    const status = String(job.status || "").toLowerCase();
    if (status === "completed" || status === "complete") {
      if (!job.url) throw new Error("動画は完成しましたが、ダウンロードURLがありません。");
      return job.url;
    }
    if (status === "failed" || status === "error" || status === "cancelled") {
      throw new Error(job.error?.message || job.message || "動画生成に失敗しました。");
    }
  }
  throw new Error("生成に時間がかかっています。時間をおいて状態を確認してください。");
}

async function generate({ prompt, imageUrl, interaction }) {
  if (!AGNES_API_KEY) throw new Error("Agnes AIのAPIキーが設定されていません。");
  if (!AGNES_ALLOW_GENERATION) {
    throw new Error("動画生成は安全のため停止中です。Agnes AIの料金・無料枠・利用条件を保護者の方と確認してから設定してください。");
  }

  await interaction.editReply("🎬 Agnes AIに動画生成を依頼しています。無料枠や利用上限はアカウント条件によって異なります…");

  const body = {
    model: MODEL,
    prompt,
    mode: imageUrl ? "img2video" : "text",
    seconds: DURATION_SECONDS,
    size: "720P",
    aspect_ratio: "16:9",
  };
  if (imageUrl) body.first_frame = imageUrl;

  const created = await api("/v1/videos", {
    method: "POST",
    headers: { "Idempotency-Key": require("node:crypto").randomUUID() },
    body: JSON.stringify(body),
  });
  const videoId = created.video_id;
  if (!videoId) throw new Error("Agnes AIからvideo_idが返りませんでした。");
  const videoUrl = await waitForVideo(videoId);

  const videoResponse = await fetch(videoUrl, { signal: AbortSignal.timeout(120000) });
  if (!videoResponse.ok) throw new Error("完成した動画をダウンロードできませんでした。");
  const buffer = Buffer.from(await videoResponse.arrayBuffer());

  if (buffer.length <= MAX_DISCORD_UPLOAD) {
    await interaction.editReply({
      content: "✅ 動画が完成したよ！（5秒・720P）",
      files: [new AttachmentBuilder(buffer, { name: "agnes-ai-video.mp4" })],
    });
  } else {
    await interaction.editReply("✅ 動画が完成したよ！（ファイルが大きいためリンクで送るね）\n" + videoUrl);
  }
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "help") {
    return interaction.reply({
      ephemeral: true,
      content: "**AI動画Botの使い方**\n/video prompt:作りたい動画 — 文章から動画\n/image photo:写真 prompt:動き — 写真から動画\n/status — Botと接続状態\n\n動画エンジンはAgnes AIです。無料・無制限を保証するものではありません。"
    });
  }

  if (interaction.commandName === "status") {
    return interaction.reply({
      ephemeral: true,
      content: "Discord Bot: " + (client.isReady() ? "オンライン ✅" : "起動中") +
        "\n動画エンジン: Agnes AI" +
        "\nAPIキー: " + (AGNES_API_KEY ? "設定あり" : "未設定") +
        "\n動画生成: " + (AGNES_ALLOW_GENERATION ? "許可設定あり" : "安全のため停止中")
    });
  }

  if (interaction.commandName === "video" || interaction.commandName === "image") {
    const isImage = interaction.commandName === "image";
    const prompt = interaction.options.getString("prompt", true);
    let imageUrl = null;

    if (isImage) {
      const photo = interaction.options.getAttachment("photo", true);
      if (!photo.contentType?.startsWith("image/")) {
        return interaction.reply({ ephemeral: true, content: "画像ファイルを添付してください。" });
      }
      if (photo.size > 8 * 1024 * 1024) {
        return interaction.reply({ ephemeral: true, content: "写真は8MB以下にしてください。" });
      }
      imageUrl = photo.url;
    }

    await interaction.deferReply({ ephemeral: true });
    try {
      await generate({ prompt, imageUrl, interaction });
    } catch (error) {
      console.error("Agnes AI generation failed:", error);
      await interaction.editReply("❌ 生成できませんでした。\n" + error.message);
    }
  }
});

const server = http.createServer((req, res) => {
  if (req.url === "/" || req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({
      ok: true,
      bot: client.isReady(),
      generationEngine: "agnes-ai",
      generationEnabled: AGNES_ALLOW_GENERATION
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
