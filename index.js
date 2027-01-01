const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events, AttachmentBuilder } = require("discord.js");
const http = require("node:http");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "1588155182326358127";
const POLLINATIONS_API_KEY = process.env.POLLINATIONS_API_KEY;
const POLLINATIONS_ALLOW_GENERATION = process.env.POLLINATIONS_ALLOW_GENERATION === "true";
const PORT = Number(process.env.PORT || 10000);

const API_BASE = "https://gen.pollinations.ai";
const MODEL = process.env.POLLINATIONS_VIDEO_MODEL || "google/veo-3.1-fast";
const DURATION_SECONDS = 4;
const MAX_DISCORD_UPLOAD = 8 * 1024 * 1024;

const commands = [
  new SlashCommandBuilder()
    .setName("generate")
    .setDescription("文章からAI動画を生成")
    .addStringOption(o => o.setName("prompt").setDescription("作りたい動画の内容").setRequired(true).setMaxLength(1200)),
  new SlashCommandBuilder()
    .setName("animate")
    .setDescription("写真からAI動画を生成")
    .addAttachmentOption(o => o.setName("photo").setDescription("動かしたい写真").setRequired(true))
    .addStringOption(o => o.setName("prompt").setDescription("写真に付けたい動き").setRequired(true).setMaxLength(800)),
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
  new SlashCommandBuilder().setName("ping").setDescription("Botの応答速度を確認"),
  new SlashCommandBuilder().setName("help").setDescription("使い方"),
].map(c => c.toJSON());

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.once(Events.ClientReady, c => console.log("Logged in as " + c.user.tag));
client.on("raw", packet => {
  if (packet?.t === "READY") console.log("Discord READY packet received.");
  else if (packet?.t === "RESUMED") console.log("Discord RESUMED packet received.");
});
client.on("shardReady", id => console.log("Discord shard ready:", id));

async function generateVideo({ prompt, imageUrl, interaction }) {
  if (!POLLINATIONS_API_KEY) {
    throw new Error("PollinationsのAPIキーがまだ設定されていません。");
  }
  if (!POLLINATIONS_ALLOW_GENERATION) {
    throw new Error("生成は停止中です。Pollinationsの料金・無料枠・利用条件を保護者の方と確認してから有効化してください。");
  }

  const url = new URL(API_BASE + "/video/" + encodeURIComponent(prompt));
  url.searchParams.set("model", MODEL);
  url.searchParams.set("duration", String(DURATION_SECONDS));
  url.searchParams.set("aspectRatio", "16:9");
  url.searchParams.set("safe", "true");
  if (imageUrl) url.searchParams.set("image", imageUrl);

  await interaction.editReply("🎬 Pollinations AIで動画を生成中です。完了まで数分かかる場合があります…");

  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + POLLINATIONS_API_KEY },
    signal: AbortSignal.timeout(600000),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error("Pollinations APIエラー (" + response.status + "): " + detail);
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("video") && !contentType.includes("octet-stream")) {
    throw new Error("動画ファイルではない応答が返りました。モデル設定を確認してください。");
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (!buffer.length) throw new Error("動画データが空でした。");
  if (buffer.length > MAX_DISCORD_UPLOAD) {
    throw new Error("動画は生成されましたが、Discordへの添付上限（このBotの設定では8MB）を超えました。短い動画や軽いモデルで試してください。");
  }

  await interaction.editReply({
    content: "✅ Pollinations AIの動画が完成したよ！",
    files: [new AttachmentBuilder(buffer, { name: "pollinations-video.mp4" })],
  });
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === "help") {
    return interaction.reply({
      ephemeral: true,
      content: "**AI動画Botの使い方**\n/generate prompt:作りたい動画 — 文章から動画\n/animate photo:写真 prompt:動き — 写真から動画\n/video と /image も旧コマンドとして使えます。\n/status — Botと生成エンジンの状態\n\n動画エンジン: Pollinations AI。生成には利用可能な残高が必要な場合があります。"
    });
  }

  if (interaction.commandName === "ping") {
    return interaction.reply({ ephemeral: true, content: "🏓 Pong! 応答速度: " + client.ws.ping + "ms" });
  }

  if (interaction.commandName === "status") {
    return interaction.reply({
      ephemeral: true,
      content: "Discord Bot: " + (client.isReady() ? "オンライン ✅" : "起動中") +
        "\n動画エンジン: Pollinations AI" +
        "\nAPIキー: " + (POLLINATIONS_API_KEY ? "設定あり" : "未設定") +
        "\n生成: " + (POLLINATIONS_ALLOW_GENERATION ? "有効" : "安全のため停止中") +
        "\nモデル: " + MODEL
    });
  }

  if (["generate", "video", "animate", "image"].includes(interaction.commandName)) {
    const isImage = ["animate", "image"].includes(interaction.commandName);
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
      await generateVideo({ prompt, imageUrl, interaction });
    } catch (error) {
      console.error("Pollinations video generation failed:", error);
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
      generationEngine: "pollinations",
      generationEnabled: POLLINATIONS_ALLOW_GENERATION,
      apiKeyConfigured: Boolean(POLLINATIONS_API_KEY)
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
  // Log in first so a command-registration permission error cannot keep the bot offline.
  console.log("Attempting Discord login; token is present.");
  // Do not make an HTTP REST probe before Gateway login. Connect directly.
  // Never log Discord debug output because it can contain token fragments.
  client.on("error", err => console.error("Discord client error:", err));
  client.on("shardError", err => console.error("Discord gateway shard error:", err));
  client.on("shardReady", id => console.log("Discord shard ready:", id));
  client.on("shardReconnecting", id => console.warn("Discord shard reconnecting:", id));
  client.on("shardDisconnect", (event, id) => console.warn("Discord shard disconnected:", id, "code:", event?.code));
  client.on("shardResume", (id, replayed) => console.log("Discord shard resumed:", id, "replayed:", replayed));
  client.on("warn", message => console.warn("Discord warning:", String(message).slice(0, 300)));
  // Connect directly to the Gateway and record only safe state indicators.
  console.log("Starting Discord Gateway login now.");
  const gatewayDiagnostics = setInterval(() => {
    const shard = client.ws.shards?.get(0);
    const connection = shard?.connection;
    console.log("Gateway diagnostic:", JSON.stringify({
      clientReady: client.isReady(),
      managerStatus: client.ws.status,
      shardStatus: shard?.status ?? null,
      socketReadyState: connection?.readyState ?? null,
      ping: shard?.ping ?? null,
      heartbeatAck: shard?.heartbeatAck ?? null,
      sequenceReceived: shard?.sequence != null,
      sessionPresent: Boolean(shard?.sessionId)
    }));
    if (client.isReady()) clearInterval(gatewayDiagnostics);
  }, 5000);
  gatewayDiagnostics.unref?.();

  // Categorize selected discord.js debug messages; never print raw debug text.
  client.on("debug", message => {
    const m = String(message);
    if (/WebSocket opened/i.test(m)) console.log("Gateway event: WebSocket opened.");
    else if (/Hello received/i.test(m)) console.log("Gateway event: HELLO received.");
    else if (/heartbeat acknowledged/i.test(m)) console.log("Gateway event: heartbeat acknowledged.");
    else if (/identif(y|ying)/i.test(m)) console.log("Gateway event: IDENTIFY stage.");
    else if (/Dispatching.*READY|READY.*dispatch/i.test(m)) console.log("Gateway event: READY dispatch.");
    else if (/WebSocket closing|WebSocket closed/i.test(m)) console.warn("Gateway event: WebSocket closing/closed.");
  });

  const loginTimeout = setTimeout(() => {
    if (!client.isReady()) console.error("Discord Gateway login has not completed after 60 seconds.");
  }, 60000);
  loginTimeout.unref?.();
  await client.login(TOKEN);
  clearTimeout(loginTimeout);
  console.log("Discord login requested successfully.");

  const rest = new REST({ version: "10" }).setToken(TOKEN);
  try {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log("Slash commands registered successfully.");
  } catch (error) {
    console.error("Slash command registration failed (bot remains online):", error);
  }
})().catch(err => console.error("Discord startup failed:", err));

process.on("SIGTERM", () => {
  client.destroy();
  server.close(() => process.exit(0));
});
