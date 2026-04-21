import express from "express";
import cors from "cors";
import axios from "axios";
import "dotenv/config";

const app = express();
app.use(cors());

const DEFAULT_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function normalizeQuery(text) {
  return (text || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

async function isFetchableImageUrl(url) {
  if (!url || typeof url !== "string") return false;
  const candidate = url.trim();
  if (!(candidate.startsWith("http://") || candidate.startsWith("https://"))) return false;

  const commonConfig = {
    timeout: 8000,
    maxRedirects: 5,
    validateStatus: () => true,
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    },
  };

  try {
    const headResp = await axios.head(candidate, commonConfig);
    const headType = (headResp.headers?.["content-type"] || "").toLowerCase();
    if (headResp.status >= 200 && headResp.status < 300 && headType.startsWith("image/")) return true;
  } catch (_) {
    // Some hosts reject HEAD; fall through to GET probe.
  }

  try {
    const getResp = await axios.get(candidate, {...commonConfig, responseType: "stream"});
    const getType = (getResp.headers?.["content-type"] || "").toLowerCase();
    if (getResp.data && typeof getResp.data.destroy === "function") getResp.data.destroy();
    return getResp.status >= 200 && getResp.status < 300 && getType.startsWith("image/");
  } catch (_) {
    return false;
  }
}

function buildPublicBaseUrl(req) {
  const forwardedProto = (req.get("x-forwarded-proto") || "").split(",")[0].trim();
  const proto = forwardedProto || req.protocol || "http";
  return `${proto}://${req.get("host")}`;
}

app.get("/api/proxy-image", async (req, res) => {
  const url = (req.query.url || "").toString().trim();
  if (!url) return res.status(400).json({error: "Missing url"});

  try {
    const resp = await axios.get(url, {
      responseType: "arraybuffer",
      timeout: 12000,
      maxRedirects: 5,
      headers: {
        "User-Agent": DEFAULT_UA,
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      validateStatus: () => true,
    });

    const contentType = (resp.headers?.["content-type"] || "").toLowerCase();
    if (resp.status < 200 || resp.status >= 300 || !contentType.startsWith("image/")) {
      return res.status(502).json({error: "image_fetch_failed", status: resp.status, contentType});
    }

    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.send(Buffer.from(resp.data));
  } catch (e) {
    return res.status(502).json({error: "proxy_failed"});
  }
});

app.get("/api/image-search", async (req, res) => {
  const q = (req.query.q || "").toString().trim();
  if (!q) return res.status(400).json({ error: "Missing q" });

  try {
    const serpKey = process.env.SERPAPI_KEY;
    if (!serpKey) return res.status(500).json({ error: "Missing SERPAPI_KEY" });

    const { data } = await axios.get("https://serpapi.com/search.json", {
      params: {
        engine: "google_images",
        q: `${q} food dish`,
        safe: "active",
        api_key: serpKey,
      },
      timeout: 10000,
    });

    const imageResults = Array.isArray(data?.images_results) ? data.images_results : [];
    // Try a handful of candidates and only return a URL that is actually fetchable as an image.
    const candidates = imageResults
      .flatMap((x) => [x?.original, x?.thumbnail])
      .filter((u) => typeof u === "string" && u.trim().length > 0);

    let selectedImageUrl = null;
    const queryKey = normalizeQuery(q);
    const maxCandidates = Math.min(candidates.length, 10);
    for (let i = 0; i < maxCandidates; i++) {
      const url = candidates[i];
      // Prefer candidates that mention the query text in URL to improve relevance.
      if (queryKey && !normalizeQuery(url).includes(queryKey) && i < 3) {
        // still try later entries if first few don't include query
      }
      const ok = await isFetchableImageUrl(url);
      if (ok) {
        selectedImageUrl = url;
        break;
      }
    }

    if (!selectedImageUrl) {
      return res.json({ imageUrl: null });
    }

    const proxyUrl =
      buildPublicBaseUrl(req) + "/api/proxy-image?url=" + encodeURIComponent(selectedImageUrl);
    return res.json({ imageUrl: proxyUrl, originalImageUrl: selectedImageUrl });
  } catch (e) {
    return res.status(500).json({ error: "search_failed" });
  }
});

const port = process.env.PORT || 8787;
app.listen(port, "0.0.0.0", () => {
  console.log(`Image backend listening on 0.0.0.0:${port}`);
  console.log(`Local URL: http://localhost:${port}`);
});