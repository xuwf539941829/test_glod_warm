// functions/api/warmup.ts

import { runEdgeRequest } from "../../services/perfopsService";
import { discoverSitemapUrls } from "../../services/geminiService";
import { GLOBAL_REGIONS } from "../../constants";

export const onRequestPost: PagesFunction<{
  GLOBALPING_TOKEN: string;
}> = async (context) => {
  try {
    // 1. 获取请求体 (等同于 req.body)
    const body: any = await context.request.json();
    const { 
      url, 
      nodes = GLOBAL_REGIONS, 
      delay = 500, 
      safeMode = true, 
      token = body.token || context.env.GLOBALPING_TOKEN, 
      discover = false 
    } = body;

    // 2. 参数校验
    if (!url) {
      return new Response(JSON.stringify({ error: "Target URL(s) required" }), { status: 400 });
    }
    if (!token) {
      return new Response(JSON.stringify({ error: "GlobalPing API Token is required." }), { status: 400 });
    }

    // 3. URL 处理逻辑 (保持你原有的逻辑)
    const rawInputs = Array.isArray(url) ? url : url.split(/[\n,]+/).map((u: string) => u.trim()).filter((u: string) => !!u);
    let urlsToWarm: string[] = [];

    if (discover) {
      for (const u of rawInputs) {
        try {
          const discovered = await discoverSitemapUrls(u, true);
          urlsToWarm = [...urlsToWarm, ...discovered];
        } catch (e) {
          urlsToWarm.push(u.startsWith('http') ? u : `https://${u}`);
        }
      }
      urlsToWarm = Array.from(new Set(urlsToWarm));
    } else {
      urlsToWarm = rawInputs.map((u: string) => u.startsWith('http') ? u : `https://${u}`);
    }

    // 4. 执行循环逻辑
    const results: any[] = [];
    let currentNodes = [...nodes];
    const batchSize = safeMode ? 3 : 5;
    let stopExecution = false;

    for (let i = 0; i < urlsToWarm.length; i++) {
      if (stopExecution) break;
      const target = urlsToWarm[i];
      const nodesToExclude: string[] = [];

      let j = 0;
      while (j < currentNodes.length) {
        if (stopExecution) break;
        const batch = currentNodes.slice(j, j + batchSize);
        let batchHasError = false;

        for (const node of batch) {
          // 调用你封装好的 service
          const apiResult = await runEdgeRequest(target, node.name, node.country, token);
          
          if (apiResult.isNodeMissing) {
            nodesToExclude.push(node.id);
            continue;
          }

          results.push({
            url: target,
            node: node.name,
            iata: node.iata,
            status: apiResult.error ? 'error' : 'success',
            latency: apiResult.latency,
            error: apiResult.error
          });
          if (apiResult.error && !apiResult.isNodeMissing) {
            batchHasError = true;
            if (apiResult.error.toLowerCase().includes('too_many_probes')) {
              stopExecution = true;
              break;
            }
          }

          // 这里的 setTimeout 在 Cloudflare Workers 中是支持的
          await new Promise(r => setTimeout(r, safeMode ? delay : 200));
        }

        j += batchSize;
        if (!batchHasError) {
          await new Promise(r => setTimeout(r, safeMode ? delay * 2 : 100));
        }
      }

      if (nodesToExclude.length > 0) {
        currentNodes = currentNodes.filter(n => !nodesToExclude.includes(n.id));
      }
    }

    // 5. 返回结果 (等同于 res.json)
    const summary = {
      totalPaths: urlsToWarm.length,
      totalNodes: nodes.length,
      requestsExecuted: results.length,
      successCount: results.filter(r => r.status === 'success').length,
      errorCount: results.filter(r => r.status === 'error').length,
      avgLatency: Math.round(results.reduce((acc, r) => acc + (r.latency || 0), 0) / (results.length || 1))
    };

    return new Response(JSON.stringify({
      success: true,
      message: stopExecution ? "Aborted due to rate limits." : "Completed successfully.",
      summary,
      results: results.slice(0, 100)
    }), {
      headers: { "Content-Type": "application/json" }
    });

  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }
};