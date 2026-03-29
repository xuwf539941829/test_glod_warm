import { GoogleGenAI, Type } from "@google/genai";
import { CacheAnalysis } from "../types";
import { Language } from "../translations";

// --- 删除了顶层的 const ai 初始化，因为它会导致 process is not defined 错误 ---

export async function analyzeWebsite(
  targets: string, 
  lang: Language, 
  apiKey: string, // 新增：从外部传入 API Key
  isCloudflare: boolean = false
): Promise<CacheAnalysis> {
  // 在函数内部初始化
  const ai = new GoogleGenAI({ apiKey });
  
  const langPrompt = lang === 'zh' ? "请使用中文回答所有字段。" : "Please answer all fields in English.";
  const cfPrompt = isCloudflare 
    ? "The user has specified these sites use Cloudflare. Focus your analysis on Cloudflare-specific features like Tiered Cache and Cache Reserve." 
    : "General CDN analysis.";
  
  const response = await ai.models.generateContent({
    model: "gemini-1.5-flash", // 建议使用正式版模型名称
    contents: `Analyze these website(s) or sitemap(s) for a global cache warming strategy: 
    ${targets}
    ... (省略中间 prompt 内容) ...`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
          priorityUrls: { type: Type.ARRAY, items: { type: Type.STRING } },
          detectedTech: { type: Type.STRING },
          cacheScore: { type: Type.NUMBER }
        },
        required: ["recommendations", "priorityUrls", "detectedTech", "cacheScore"]
      }
    }
  });

  try {
    return JSON.parse(response.text.trim());
  } catch (e) {
    console.error("Failed to parse AI response", e);
    return {
      recommendations: ["Ensure Cache-Control headers are set"],
      priorityUrls: targets.split(/[\n,]+/).map(t => t.trim()).filter(t => t),
      detectedTech: "Multi-platform / General Web",
      cacheScore: 50
    };
  }
}

/**
 * Discovers URLs from a target. 
 */
export async function discoverSitemapUrls(
  targetUrl: string, 
  apiKey: string, // 新增：从外部传入 API Key
  isManualDiscovery: boolean = false
): Promise<string[]> {
  // 在函数内部初始化
  const ai = new GoogleGenAI({ apiKey });

  // Normalize URL
  let baseUrl = targetUrl.trim();
  if (!baseUrl.startsWith('http')) baseUrl = `https://${baseUrl}`;

  const isDirectSitemap = baseUrl.toLowerCase().endsWith('.xml');

  if (!isDirectSitemap && !isManualDiscovery) {
    return [baseUrl];
  }

  // Attempt 1: Physical Fetch
  try {
    const sitemapUrl = isDirectSitemap ? baseUrl : (baseUrl.endsWith('/') ? `${baseUrl}sitemap.xml` : `${baseUrl}/sitemap.xml`);
    const response = await fetch(sitemapUrl);
    if (response.ok) {
      const text = await response.text();
      const locMatch = text.match(/<loc>(.*?)<\/loc>/g);
      if (locMatch) {
        return locMatch.map(m => m.replace(/<\/?loc>/g, '').trim()).filter(l => l);
      }
    }
  } catch (e) {
    console.warn(`Direct sitemap fetch failed for ${baseUrl}.`);
  }

  // Fallback: AI Reconstruction
  const response = await ai.models.generateContent({
    model: "gemini-1.5-flash", 
    contents: `I am performing a global CDN cache warmup for ${baseUrl}... (省略) ...`,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          urls: {
            type: Type.ARRAY,
            items: { type: Type.STRING }
          }
        },
        required: ["urls"]
      }
    }
  });

  try {
    const data = JSON.parse(response.text.trim());
    return data.urls && data.urls.length > 0 ? data.urls : [baseUrl];
  } catch (e) {
    return [baseUrl];
  }
}