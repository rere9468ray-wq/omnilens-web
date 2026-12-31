/**
 * Vercel Serverless Function: POST /api/analyze
 * 固定在美國機房 (iad1 / US East) 執行，避開香港機房的 Gemini API 地區封鎖。
 *
 * 環境變數設定（Vercel Dashboard → Settings → Environment Variables）：
 *   GEMINI_API_KEY  - 必填，Gemini API 金鑰
 *   GEMINI_MODEL    - 選填，預設 "gemini-3.5-flash-lite"
 */

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    name: { type: "STRING", description: "物體繁體中文名稱，看不清楚則填 '未知'" },
    name_confidence: { type: "NUMBER", description: "名稱信心度 0~1" },
    purpose: { type: "STRING", description: "主要用途（簡短一句話），看不清楚則填 '未知'" },
    purpose_confidence: { type: "NUMBER", description: "用途信心度 0~1" },
    brand: { type: "STRING", description: "依清楚可見的文字或 logo 判斷的品牌；看不清楚填 '未知'" },
    brand_confidence: { type: "NUMBER", description: "品牌信心度 0~1；未知時必須為 0" },
    model: { type: "STRING", description: "依清楚可見的文字或 logo 判斷的型號；看不清楚填 '未知'" },
    model_confidence: { type: "NUMBER", description: "型號信心度 0~1；未知時必須為 0" },
    reference_price: { type: "STRING", description: "參考價格區間（例如 '參考約 NT$ 1,500'）；看不清楚填 '未知'" },
    price_confidence: { type: "NUMBER", description: "價格信心度 0~1；未知時必須為 0" }
  },
  required: [
    "name",
    "name_confidence",
    "purpose",
    "purpose_confidence",
    "brand",
    "brand_confidence",
    "model",
    "model_confidence",
    "reference_price",
    "price_confidence"
  ]
};

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", process.env.ALLOWED_ORIGIN || "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Missing GEMINI_API_KEY environment variable" });
  }

  const payload = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const imageBase64 = typeof payload.imageBase64 === "string" ? payload.imageBase64.trim() : "";
  const mimeType = typeof payload.mimeType === "string" ? payload.mimeType : "image/jpeg";
  const fallbackLabel = typeof payload.fallbackLabel === "string" ? payload.fallbackLabel : "object";

  if (!imageBase64) {
    return res.status(400).json({ error: "imageBase64 is required" });
  }

  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const prompt = [
    "你是電腦視覺與工業設計專家。請辨識圖片中的主要物體，並以繁體中文回覆。",
    `本地偵測器初步標籤為「${fallbackLabel}」。`,
    "【重要規則】請讀取物體上清楚可見的文字與 logo 來判斷品牌與型號；",
    "看不清楚或無法直接確認時，該欄位必須回答「未知」，並將對應信心度設為 0，絕對不可猜測。",
    "名稱、用途、品牌、型號、價格皆必須回傳 0~1 的信心度；價格必須標示為「參考」（例如：參考約 NT$ 1,200）。"
  ].join("");

  const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const geminiResp = await fetch(geminiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { inline_data: { mime_type: mimeType, data: imageBase64 } },
              { text: prompt }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: RESPONSE_SCHEMA
        }
      })
    });

    if (!geminiResp.ok) {
      const errText = await geminiResp.text();
      return res.status(502).json({
        error: `Gemini API error (${geminiResp.status})`,
        detail: errText.slice(0, 500)
      });
    }

    const geminiData = await geminiResp.json();
    const text = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return res.status(502).json({ error: "Empty response from Gemini" });
    }

    const parsed = JSON.parse(text);
    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({
      error: "Analyze request failed",
      detail: String(err).slice(0, 300)
    });
  }
}
