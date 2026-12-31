const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events, AttachmentBuilder } = require("discord.js");
const http = require("node:http");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588040044650954844";
const MAGIC_HOUR_API_KEY = process.env.MAGIC_HOUR_API_KEY;
const PORT = Number(process.env.PORT || 10000);

const API_BASE = "https://api.magichour.ai";
const MODEL = "ltx-2.5";
const RESOLUTION = "480p";
const DURATION_SECONDS = 5;
const MAX_DISCORD_UPLOAD = 8 * 1024 * 1024;

const commands = [
  new SlashCommandBuilder()
    .setName("video")
    .setDescription("文章から5秒のAI動画を生成")
    .addStringOption(o => o.setName("prompt").setDescription("作りたい動画の内容").setRequired(true).setMaxLength(1200)),
  new SlashCommandBuilder()
    .setName("image")
    .setDescription("写真から5秒のAI動画を生成")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい写真").setRequired(true))
    .addStringOption(o => o.setName("prompt").setDescription("写真に付けたい動き").setRequired(true).setMaxLength(800)),
  new SlashCommandBuilder().setName("status").setDescription("Botと動画生成の状態を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(c => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(path, options = {}) {
  if (!MAGIC_HOUR_API_KEY) throw new Error("Magic Hourのキーがまだ設定されていません。");
  const response = await fetch(API_BASE + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + MAGIC_HOUR_API_KEY,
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

async function getBalance() {
  const account = await api("/v1/account");
  const credits = Number(account.credits ?? account.balance?.credits ?? account.data?.credits);
  if (!Number.isFinite(credits)) throw new Error("残りクレジットを確認できませんでした。");
  return credits;
}

async function estimate(tool) {
  const query = new URLSearchParams({
    tool,
    model: MODEL,
    resolution: RESOLUTION,
    end_seconds: String(DURATION_SECONDS),
    audio: "false",
  });
  const quote = await api("/v1/estimate/video?" + query.toString());
  const cost = Number(quote.estimated_credits ?? quote.estimatedCredits);
  if (!Number.isFinite(cost) || cost <= 0) throw new Error("生成に必要なクレジット数を確認できませんでした。");
  return cost;
}

async function waitForVideo(projectId) {
  for (let i = 0; i < 120; i++) {
    await sleep(5000);
    const job = await api("/v1/video-projects/" + encodeURIComponent(projectId));
    if (job.status === "complete") {
      const url = job.downloads?.find(x => x?.url)?.url;
      if (!url) throw new Error("動画は完成しましたが、ダウンロードURLがありません。");
      return url;
    }
    if (job.status === "error" || job.status === "canceled") {
      throw new Error(job.error?.message || "動画生成に失敗しました。");
    }
  }
  throw new Error("生成に時間がかかっています。Magic Hourの履歴で状態を確認してください。");
}

async function generate({ prompt, imageUrl, interaction }) {
  const tool = imageUrl ? "image-to-video" : "text-to-video";
  const account = await api("/v1/account");
  const balance = Number(account.credits);
  if (!Number.isFinite(balance)) throw new Error("残りクレジットを確認できませんでした。");
  if (account.auto_reload?.status === "active" || account.auto_reload?.status === "auto_reload_pending") {
    throw new Error("自動チャージが有効、または処理中のため生成を停止しました。保護者の方とMagic Hourの設定を確認してください。");
  }
  const cost = await estimate(tool);
  if (balance < cost) {
    throw new Error("無料クレジットが足りません。必要: " + cost + " / 残り: " + balance + "。有料購入や自動チャージはせず、ここで停止しました。");
  }

  await interaction.editReply("🎬 生成を開始します。今回の見積もり: " + cost + "クレジット / 残り: " + balance + "クレジット。5秒・480pで生成中…");

  const body = {
    name: "Discord AI Video",
    model: MODEL,
    resolution: RESOLUTION,
    end_seconds: DURATION_SECONDS,
    audio: false,
    style: { prompt },
  };
  if (imageUrl) body.assets = { image_file_path: imageUrl };
  else body.aspect_ratio = "16:9";

  const created = await api(imageUrl ? "/v1/image-to-video" : "/v1/text-to-video", {
    method: "POST",
    headers: { "Idempotency-Key": require("node:crypto").randomUUID() },
    body: JSON.stringify(body),
  });
  const projectId = created.id || created.project_id;
  if (!projectId) throw new Error("Magic Hourから生成IDが返りませんでした。");
  const videoUrl = await waitForVideo(projectId);

  const videoResponse = await fetch(videoUrl, { signal: AbortSignal.timeout(120000) });
  if (!videoResponse.ok) throw new Error("完成した動画をダウンロードできませんでした。");
  const buffer = Buffer.from(await videoResponse.arrayBuffer());

  if (buffer.length <= MAX_DISCORD_UPLOAD) {
    await interaction.editReply({
      content: "✅ 動画が完成したよ！（5秒・480p）\n使用クレジット: " + (created.credits_charged ?? cost),
      files: [new AttachmentBuilder(buffer, { name: "ai-video.mp4" })],
    });
  } else {
    await interaction.editReply("✅ 動画が完成したよ！（Discord添付上限より大きいためリンクで送るね）\n" + videoUrl);
  }
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "help") {
    return interaction.reply({
      ephemeral: true,
      content: "**AI動画Botの使い方**\n/video prompt:作りたい動画 — 文章から動画\n/image photo:写真 prompt:動き — 写真から動画\n/status — Botとクレジットの状態\n\n5秒・480pで生成します。生成前に必要クレジットと残高を確認し、足りない場合は開始しません。自動チャージは行いません。"
    });
  }

  if (interaction.commandName === "status") {
    let creditText = "未接続";
    if (MAGIC_HOUR_API_KEY) {
      try { creditText = "残り " + await getBalance() + " クレジット"; }
      catch (e) { creditText = "確認できません: " + e.message; }
    }
    return interaction.reply({
      ephemeral: true,
      content: "Discord Bot: " + (client.isReady() ? "オンライン ✅" : "起動中") +
        "\n動画エンジン: " + (MAGIC_HOUR_API_KEY ? "Magic Hour接続設定あり" : "未設定") +
        "\nクレジット: " + creditText
    });
  }

  if (interaction.commandName === "video" || interaction.commandName === "image") {
    if (!MAGIC_HOUR_API_KEY) {
      return interaction.reply({
        ephemeral: true,
        content: "動画生成キーがまだ設定されていません。キーはチャットやDiscordに貼らず、保護者の方と確認したうえでRenderの秘密環境変数 MAGIC_HOUR_API_KEY に設定してください。"
      });
    }

    const isImage = interaction.commandName === "image";
    const prompt = isImage
      ? interaction.options.getString("prompt", true)
      : interaction.options.getString("prompt", true);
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
      console.error("Magic Hour generation failed:", error);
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
      generationEngine: MAGIC_HOUR_API_KEY ? "magic-hour" : "not-configured",
      autoReload: false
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
