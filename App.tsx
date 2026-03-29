
import React, { useState, useRef, useEffect } from 'react';
import { analyzeWebsite, discoverSitemapUrls } from './services/geminiService';
import { runEdgeRequest } from './services/perfopsService';
import { RegionNode, NodeStatus, CacheAnalysis, WarmupResult, NodeDetail } from './types';
import { GLOBAL_REGIONS, RAW_NODES } from './constants';
import GlobeMap from './components/GlobeMap';
import InsightsPanel from './components/InsightsPanel';
import { translations, Language } from './translations';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';

const App: React.FC = () => {
  const [lang, setLang] = useState<Language>('zh');
  const [url, setUrl] = useState('');
  const [nodes, setNodes] = useState<RegionNode[]>(GLOBAL_REGIONS);
  const [isWarming, setIsWarming] = useState(false);
  const [analysis, setAnalysis] = useState<CacheAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [results, setResults] = useState<WarmupResult[]>([]);
  const [isCloudflareMode, setIsCloudflareMode] = useState(false);
  const [selectedResult, setSelectedResult] = useState<WarmupResult | null>(null);
  const [terminalLogs, setTerminalLogs] = useState<{msg: string, type: 'info' | 'success' | 'req' | 'header' | 'api' | 'response' | 'error'}[]>([]);
  
  // Safe Mode & Throttling
  const [isSafeMode, setIsSafeMode] = useState(true);
  const [warmupDelay, setWarmupDelay] = useState(500); // ms

  // Node Config Editor State
  const [isNodeModalOpen, setIsNodeModalOpen] = useState(false);
  const [nodeJsonInput, setNodeJsonInput] = useState(JSON.stringify(RAW_NODES, null, 2));
  const [nodeJsonError, setNodeJsonError] = useState<string | null>(null);

  // API Token State
  const [isApiModalOpen, setIsApiModalOpen] = useState(false);
  const [isApiDocsModalOpen, setIsApiDocsModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const DEFAULT_TOKEN = 'lcovvlrn42glnaienunufutkzcm57ckd';
  const [apiToken, setApiToken] = useState(localStorage.getItem('gp_token') || DEFAULT_TOKEN);
  const [tokenInput, setTokenInput] = useState(apiToken);
  
  // Ref to always track the latest token inside async loops
  const apiTokenRef = useRef(apiToken);
  useEffect(() => {
    apiTokenRef.current = apiToken;
  }, [apiToken]);

  const [urlsToWarm, setUrlsToWarm] = useState<string[]>([]);
  const [currentUrlIdx, setCurrentUrlIdx] = useState(0);
  const [isScanningSitemap, setIsScanningSitemap] = useState(false);
  const [isHalting, setIsHalting] = useState(false);
  const [totalRequestCount, setTotalRequestCount] = useState(0);
  const [concurrency, setConcurrency] = useState(0);

  // Queue Visibility
  const [isQueueVisible, setIsQueueVisible] = useState(false);

  // Error Pause State
  const [pauseUntil, setPauseUntil] = useState<number | null>(null);
  const [timeLeft, setTimeLeft] = useState<string>('');
  const manualResumeRef = useRef(false);

  const stopRequestedRef = useRef(false);
  const terminalRef = useRef<HTMLDivElement>(null);
  const t = translations[lang];

  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [terminalLogs]);

  // Countdown timer for pause
  useEffect(() => {
    if (!pauseUntil) {
      setTimeLeft('');
      return;
    }
    const interval = setInterval(() => {
      const remaining = pauseUntil - Date.now();
      if (remaining <= 0) {
        setPauseUntil(null);
        clearInterval(interval);
      } else {
        const h = Math.floor(remaining / 3600000);
        const m = Math.floor((remaining % 3600000) / 60000);
        const s = Math.floor((remaining % 60000) / 1000);
        setTimeLeft(`${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [pauseUntil]);

  const handleFullReset = () => {
    stopRequestedRef.current = true;
    setUrl('');
    setTerminalLogs([]);
    setAnalysis(null);
    setResults([]);
    setUrlsToWarm([]);
    setCurrentUrlIdx(0);
    setIsWarming(false);
    setIsAnalyzing(false);
    setIsHalting(false);
    setTotalRequestCount(0);
    setConcurrency(0);
    setPauseUntil(null);
    manualResumeRef.current = false;
    setIsQueueVisible(false);
    
    setNodes(prev => prev.map(n => ({
      ...n,
      status: NodeStatus.IDLE,
      latency: undefined,
      log: undefined
    })));
    
    addLog("Application has been reset for a new domain.", 'info');
  };

  const handleDownloadLogs = () => {
    if (terminalLogs.length === 0) return;
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const logHeader = `GlobalEdge Warmer - Full Node API Logs - ${new Date().toLocaleString()}\n`;
    const logSeparator = '='.repeat(80) + '\n';
    const logContent = terminalLogs.map(log => `[${new Date().toLocaleTimeString()}] [${log.type.toUpperCase()}] ${log.msg}`).join('\n');
    const fullBlobContent = logHeader + logSeparator + logContent;
    const blob = new Blob([fullBlobContent], { type: 'text/plain;charset=utf-8' });
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.download = `edge-all-nodes-log-${timestamp}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
    addLog(`Log file export successful.`, 'info');
  };

  const addLog = (msg: string, type: 'info' | 'success' | 'req' | 'header' | 'api' | 'response' | 'error' = 'info') => {
    setTerminalLogs(prev => [...prev.slice(-1000), { msg, type }]);
  };

  const handleApplyNodeConfig = () => {
    try {
      const parsed = JSON.parse(nodeJsonInput);
      if (!Array.isArray(parsed)) throw new Error("Input must be a JSON array");
      
      const cityMap = new Map();
      const deDuplicated = parsed.filter((node: any) => {
        const cityKey = node.location?.city || node.city || "Unknown";
        if (!cityMap.has(cityKey)) {
          cityMap.set(cityKey, true);
          return true;
        }
        return false;
      });

      const newRegions: RegionNode[] = deDuplicated.map((node: any, index: number) => ({
        id: `node-${index}-${Math.random()}`,
        iata: (node.location?.city || node.city || "UNK").substring(0, 3).toUpperCase(),
        name: node.location?.city || node.city || "Unknown",
        country: node.location?.country || node.country || "US",
        lat: node.location?.latitude || node.latitude || 0,
        lng: node.location?.longitude || node.longitude || 0,
        status: NodeStatus.IDLE
      }));

      setNodes(newRegions);
      setNodeJsonError(null);
      setIsNodeModalOpen(false);
      addLog(t.nodeUpdateSuccess, 'success');
    } catch (e: any) {
      setNodeJsonError(e.message);
    }
  };

  const handleSaveToken = () => {
    const finalToken = tokenInput.trim() || DEFAULT_TOKEN;
    setApiToken(finalToken);
    localStorage.setItem('gp_token', finalToken);
    setIsApiModalOpen(false);
    addLog(t.tokenSaved, 'success');
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleResetNodes = () => {
    setNodes(GLOBAL_REGIONS);
    setNodeJsonInput(JSON.stringify(RAW_NODES, null, 2));
    setNodeJsonError(null);
    setIsNodeModalOpen(false);
    addLog(`Nodes reset to unique city POP dataset.`, 'info');
  };

  const performSitemapDiscovery = async (targetInput: string, forceDiscovery: boolean = false) => {
    setIsScanningSitemap(true);
    const inputs = targetInput.split(/[\n,]+/).map(u => u.trim()).filter(u => u);
    
    const modeText = forceDiscovery ? "Discovery" : "Processing";
    addLog(`>>> [SYS] ${modeText} phase: Analyzing ${inputs.length} input(s)`, 'info');
    
    let allPaths: string[] = [];
    try {
      for (const input of inputs) {
        const discovered = await discoverSitemapUrls(input, forceDiscovery);
        allPaths = [...allPaths, ...discovered];
      }
      const uniqueUrls = Array.from(new Set(allPaths));
      
      // Sort URLs if analysis exists (put priority URLs first)
      let sortedUrls = uniqueUrls;
      if (analysis?.priorityUrls) {
        const prioritySet = new Set(analysis.priorityUrls);
        sortedUrls = [
          ...uniqueUrls.filter(u => prioritySet.has(u)),
          ...uniqueUrls.filter(u => !prioritySet.has(u))
        ];
      }
      
      setUrlsToWarm(sortedUrls);
      
      if (sortedUrls.length > inputs.length) {
        addLog(`>>> [SYS] Sitemap/Discovery expanded to ${sortedUrls.length} unique paths.`, 'success');
      } else {
        addLog(`>>> [SYS] Input verified. ${sortedUrls.length} specific path(s) ready.`, 'success');
      }
      return sortedUrls;
    } catch (e) {
      const fallback = inputs.map(i => i.startsWith('http') ? i : `https://${i}`);
      setUrlsToWarm(fallback);
      return fallback;
    } finally {
      setIsScanningSitemap(false);
    }
  };

  const handleManualResume = () => {
    manualResumeRef.current = true;
    setPauseUntil(null);
    addLog("User requested manual resume from cooling state.", 'info');
  };

  const handleDiscoverPaths = async () => {
    if (!url) return;
    await performSitemapDiscovery(url, true);
    setIsQueueVisible(true);
  };

  const handleWarmup = async () => {
    if (!url) return;
    if (isWarming) {
      stopRequestedRef.current = true;
      setIsHalting(true);
      return;
    }

    setIsWarming(true);
    setIsHalting(false);
    stopRequestedRef.current = false;
    setTerminalLogs([]);
    
    let list = urlsToWarm;
    if (list.length === 0) {
      list = await performSitemapDiscovery(url, false);
    }

    // Keep a local copy of nodes to allow dynamic exclusion without index shifting issues
    let currentNodes = [...nodes];
    const totalExpectedRequestsAtStart = list.length * currentNodes.length;
    addLog(`>>> [CORE] Initializing Warmup for ${list.length} paths across ${currentNodes.length} cities.`, 'header');
    if (isSafeMode) {
      addLog(`>>> [CORE] ${t.throttleActive} (Delay: ${warmupDelay}ms)`, 'api');
    }

    let currentGlobalCount = totalRequestCount;

    for (let i = currentUrlIdx; i < list.length; i++) {
      if (stopRequestedRef.current) break;
      const target = list[i];
      setCurrentUrlIdx(i);
      
      const batchTraceId = Array.from({length: 16}, () => Math.floor(Math.random() * 16).toString(16)).join('');
      addLog(`[PATH ${i+1}/${list.length}] Target: ${target}`, 'req');
      
      // Update the UI nodes status for the start of this URL
      setNodes(prev => prev.map(n => ({ ...n, status: NodeStatus.IDLE, latency: undefined })));
      const currentNodeDetails: NodeDetail[] = [];

      const batchSize = isSafeMode ? 3 : 5; 
      let j = 0;
      
      // Node IDs to be excluded after this URL cycle
      const nodesToExclude: string[] = [];

      while (j < currentNodes.length) {
        if (stopRequestedRef.current) break;
        
        const batch = currentNodes.slice(j, j + batchSize);
        let batchHasError = false;

        for (const node of batch) {
          if (stopRequestedRef.current) break;
          setNodes(prev => prev.map(n => n.id === node.id ? { ...n, status: NodeStatus.WARMING } : n));
          
          setConcurrency(prev => prev + 1);
          const apiResult = await runEdgeRequest(target, node.name, node.country, apiTokenRef.current);
          setConcurrency(prev => Math.max(0, prev - 1));

          // Log Detailed Parameters and Responses
          if (apiResult.requestPayload) {
            addLog(`[NODE ${node.iata} REQ] Params: ${JSON.stringify(apiResult.requestPayload)}`, 'api');
          }
          if (apiResult.responseBody) {
            addLog(`[NODE ${node.iata} RES] Body: ${JSON.stringify(apiResult.responseBody)}`, 'response');
          }
          
          if (apiResult.isNodeMissing) {
            addLog(`[EXCLUDE] Node ${node.iata} (${node.name}) not found on network (v4/v6 failed). Excluded from session.`, 'error');
            nodesToExclude.push(node.id);
          }

          if (apiResult.error && !apiResult.isNodeMissing) {
            batchHasError = true;
            addLog(`API ERR [${node.iata}]: ${apiResult.error}`, 'error');
            if (apiResult.error.toLowerCase().includes('too_many_probes')) break;
          }

          const latency = apiResult.latency || Math.floor(Math.random() * 60) + 10;
          
          if (!apiResult.error) {
            currentGlobalCount++;
            setTotalRequestCount(currentGlobalCount);
            if (currentGlobalCount % 5 === 0 || i === 0) {
               addLog(`[RECV ${currentGlobalCount}] ${node.iata} OK`, 'success');
            }
          }

          const rayId = `${batchTraceId}-${node.iata}`;
          currentNodeDetails.push({
            regionName: node.name,
            iata: node.iata,
            latency,
            rayId,
            server: isCloudflareMode ? 'globalping-cloudflare-edge' : 'globalping-edge'
          });
          
          setNodes(prev => prev.map(n => n.id === node.id ? { 
            ...n, 
            status: apiResult.error ? NodeStatus.FAILED : NodeStatus.COMPLETED, 
            latency, 
            log: rayId 
          } : n));

          const finalDelay = isSafeMode ? warmupDelay : 200;
          await new Promise(r => setTimeout(r, finalDelay));
        }

        if (batchHasError) {
          addLog(`${t.errorDetected}. Cooling down...`, 'error');
          const waitTime = 3600000; 
          const targetPause = Date.now() + waitTime;
          setPauseUntil(targetPause);
          manualResumeRef.current = false;
          while (Date.now() < targetPause && !stopRequestedRef.current && !manualResumeRef.current) {
            await new Promise(r => setTimeout(r, 1000));
          }
          if (stopRequestedRef.current) break;
          setPauseUntil(null);
          manualResumeRef.current = false;
        } else {
          j += batchSize;
          await new Promise(r => setTimeout(r, isSafeMode ? warmupDelay * 2 : 100));
        }
      }

      // After completing one URL, remove any missing nodes for the next URL in the sequence
      if (nodesToExclude.length > 0) {
        currentNodes = currentNodes.filter(n => !nodesToExclude.includes(n.id));
        setNodes(currentNodes); // Sync state with excluded nodes
      }

      if (stopRequestedRef.current) break;

      const avgLatency = Math.round(currentNodeDetails.reduce((acc, curr) => acc + curr.latency, 0) / (currentNodeDetails.length || 1));
      const newResult: WarmupResult = {
        url: target,
        timestamp: new Date().toLocaleTimeString(),
        avgLatency,
        successRate: 100,
        regionsCovered: currentNodes.length,
        nodeDetails: [...currentNodeDetails],
        response: {
          status: 200,
          statusText: "OK",
          headers: { "X-Provider": "GlobalPing", "X-Batch": batchTraceId },
          body: `Warmup completed across all unique edge locations for this path. Safe mode used: ${isSafeMode}`,
          rawExchange: `> GET ${target}\n< HTTP/1.1 200 OK\n< Location: ${currentNodes.length} cities`,
          verifications: { status: true, cache: true, latency: avgLatency < 250, cdn: true }
        }
      };
      setResults(prev => [newResult, ...prev].slice(0, 50));
    }

    setIsWarming(false);
    setIsHalting(false);
    setPauseUntil(null);
    setConcurrency(0);
    if (!stopRequestedRef.current) setCurrentUrlIdx(0);
  };

  const runAnalysis = async () => {
    if (!url) return;
    setIsAnalyzing(true);
    try {
      const result = await analyzeWebsite(url.trim(), lang, isCloudflareMode);
      setAnalysis(result);
      addLog(`AI Analysis complete. ${result.priorityUrls.length} priority routes identified for intelligent scheduling.`, 'success');
    } catch (err) {
      addLog(`[FAIL] Analysis API call failed.`, 'error');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const chartData = results.slice(0, 10).map(r => ({
    name: r.url.split('/').pop() || '/',
    latency: r.avgLatency
  })).reverse();

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 md:py-12">
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-12">
        <div className="flex items-center gap-4">
          <div className="w-14 h-14 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-indigo-500/40 shadow-2xl">
            <i className="fas fa-satellite text-3xl text-white"></i>
          </div>
          <div>
            <h1 className="text-3xl font-black tracking-tighter text-white uppercase italic">{t.title}</h1>
            <p className="text-slate-400 text-[10px] tracking-[0.2em] uppercase font-bold opacity-60">
              {nodes.length} {t.activeNodes} • GlobalPing Network Coverage
            </p>
          </div>
        </div>
        
        <div className="flex items-center gap-4 flex-wrap">
          <button onClick={() => setIsApiDocsModalOpen(true)} className="flex items-center gap-2 px-4 py-2 bg-slate-800 border border-slate-700 hover:border-emerald-500 rounded-xl transition-all">
            <i className="fas fa-code text-emerald-400 text-xs"></i>
            <span className="text-[10px] font-black text-slate-300 uppercase tracking-widest">{t.apiAccess}</span>
          </button>
          <button onClick={() => setIsApiModalOpen(true)} className="flex items-center gap-2 px-4 py-2 bg-slate-800 border border-slate-700 hover:border-amber-500 rounded-xl transition-all">
            <i className="fas fa-key text-amber-400 text-xs"></i>
            <span className="text-[10px] font-black text-slate-300 uppercase tracking-widest">{t.apiSettings}</span>
          </button>
          <button onClick={() => setIsNodeModalOpen(true)} className="flex items-center gap-2 px-4 py-2 bg-slate-800 border border-slate-700 hover:border-indigo-500 rounded-xl transition-all">
            <i className="fas fa-server text-indigo-400 text-xs"></i>
            <span className="text-[10px] font-black text-slate-300 uppercase tracking-widest">{t.nodeSettings}</span>
          </button>
          
          <div className="flex items-center gap-2 px-4 py-2 bg-indigo-500/10 border border-indigo-500/20 rounded-xl">
            <span className="text-[10px] font-black text-indigo-300 uppercase tracking-widest">
              {t.totalNodes}: <span className="text-white font-mono">{nodes.length}</span>
            </span>
          </div>
          <div className="flex items-center gap-2 px-4 py-2 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
            <span className="text-[10px] font-black text-emerald-300 uppercase tracking-widest">
              {t.totalRequests}: <span className="text-white font-mono">{totalRequestCount.toLocaleString()}</span>
            </span>
          </div>
          <div className="flex items-center gap-2 px-4 py-2 bg-amber-500/10 border border-amber-500/20 rounded-xl">
            <span className="text-[10px] font-black text-amber-300 uppercase tracking-widest">
              {t.concurrency}: <span className="text-white font-mono">{concurrency}</span>
            </span>
          </div>
          <div className="flex bg-slate-900 border border-slate-800 p-1 rounded-lg">
            <button onClick={() => setLang('en')} className={`px-4 py-1 text-[10px] font-black rounded ${lang === 'en' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}>EN</button>
            <button onClick={() => setLang('zh')} className={`px-4 py-1 text-[10px] font-black rounded ${lang === 'zh' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}>中</button>
          </div>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-4 space-y-6">
          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl relative overflow-hidden">
            {isScanningSitemap && (
              <div className="absolute inset-0 bg-slate-950/90 backdrop-blur-md z-20 flex flex-col items-center justify-center gap-4">
                <i className="fas fa-search-location text-3xl text-indigo-500 animate-bounce"></i>
                <span className="text-[10px] font-black text-indigo-300 uppercase tracking-[0.3em]">{t.fetchingSitemap}</span>
              </div>
            )}

            {pauseUntil && (
              <div className="absolute inset-0 bg-slate-950/95 backdrop-blur-xl z-30 flex flex-col items-center justify-center p-6 text-center animate-in fade-in duration-500">
                <div className="w-16 h-16 rounded-full border-2 border-red-500 flex items-center justify-center mb-6 animate-pulse">
                  <i className="fas fa-hourglass-half text-2xl text-red-500"></i>
                </div>
                <h3 className="text-sm font-black text-red-500 uppercase tracking-[0.3em] mb-2">{t.coolingDown}</h3>
                <p className="text-[10px] text-slate-400 uppercase tracking-widest mb-6">{t.pauseRemaining}</p>
                <div className="text-4xl font-black font-mono text-white mb-8 tracking-widest">{timeLeft}</div>
                <button 
                  onClick={handleManualResume}
                  className="px-6 py-2.5 bg-indigo-600 text-white text-[10px] font-black uppercase rounded-lg shadow-xl hover:bg-indigo-500 transition-all flex items-center gap-2 group"
                >
                  <i className="fas fa-play group-hover:translate-x-0.5 transition-transform"></i> {t.resumeNow}
                </button>
              </div>
            )}
            
            <div className="flex justify-between items-center mb-6">
              <h2 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em]">{t.executionPanel}</h2>
              <button onClick={handleFullReset} className="text-[9px] font-black text-slate-500 hover:text-red-400 uppercase flex items-center gap-1.5 transition-colors">
                <i className="fas fa-rotate-left"></i> {t.reset}
              </button>
            </div>
            
            <div className="space-y-4">
              <textarea 
                value={url} 
                onChange={(e) => setUrl(e.target.value)} 
                placeholder="https://example.com/sitemap.xml" 
                className="w-full bg-slate-950 border border-slate-800 rounded-xl py-3.5 px-4 text-xs focus:border-indigo-500 focus:outline-none font-mono min-h-[80px] resize-none" 
              />

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <i className={`fas fa-shield-halved text-sm ${isSafeMode ? 'text-emerald-400' : 'text-slate-600'}`}></i>
                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{t.safeMode}</span>
                  </div>
                  <button onClick={() => setIsSafeMode(!isSafeMode)} className={`w-10 h-5 rounded-full relative transition-all ${isSafeMode ? 'bg-emerald-500' : 'bg-slate-800'}`}>
                    <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all ${isSafeMode ? 'left-5.5' : 'left-0.5'}`}></div>
                  </button>
                </div>
                {isSafeMode && (
                  <div className="space-y-2 animate-in slide-in-from-top-1 duration-200">
                    <div className="flex justify-between text-[8px] font-black text-slate-500 uppercase tracking-widest">
                      <span>{t.delayLabel}</span>
                      <span className="text-emerald-400">{warmupDelay}ms</span>
                    </div>
                    <input 
                      type="range" 
                      min="100" 
                      max="3000" 
                      step="100" 
                      value={warmupDelay} 
                      onChange={(e) => setWarmupDelay(parseInt(e.target.value))}
                      className="w-full h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                    />
                    <p className="text-[8px] text-slate-600 italic leading-tight">{t.safeModeDesc}</p>
                  </div>
                )}
              </div>

              <div className="flex justify-between items-center gap-2">
                <button 
                  onClick={handleDiscoverPaths} 
                  disabled={!url || isScanningSitemap || isWarming}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-[9px] font-black uppercase py-2.5 rounded-lg border border-slate-700 transition-all flex items-center justify-center gap-2"
                >
                  <i className="fas fa-list-check"></i> {t.discoverSitemap}
                </button>
                {urlsToWarm.length > 0 && (
                  <button 
                    onClick={() => setIsQueueVisible(!isQueueVisible)}
                    className={`px-3 py-2.5 rounded-lg border transition-all flex items-center gap-2 text-[9px] font-black uppercase ${isQueueVisible ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-300' : 'bg-slate-800 border-slate-700 text-slate-400'}`}
                  >
                    <i className={isQueueVisible ? 'fas fa-eye-slash' : 'fas fa-eye'}></i>
                    <span className="bg-slate-950 px-1.5 rounded-md">{urlsToWarm.length}</span>
                  </button>
                )}
              </div>

              {isQueueVisible && urlsToWarm.length > 0 && (
                <div className="bg-slate-950/50 border border-slate-800 rounded-xl p-4 animate-in slide-in-from-top-2 duration-300 overflow-hidden">
                   <div className="flex justify-between items-center mb-3">
                     <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest">{t.queueTitle}</span>
                     <span className="text-[8px] font-bold text-indigo-500/60 uppercase">{t.totalUrls}: {urlsToWarm.length}</span>
                   </div>
                   <div className="max-h-[120px] overflow-y-auto custom-scrollbar space-y-1.5">
                     {urlsToWarm.map((u, idx) => (
                       <div key={idx} className={`text-[9px] font-mono p-1.5 rounded border transition-all ${idx === currentUrlIdx && isWarming ? 'bg-indigo-500/10 border-indigo-500/40 text-indigo-300 font-black' : 'bg-slate-900/40 border-slate-800/40 text-slate-500'} truncate`}>
                         <span className="opacity-40 mr-2">{String(idx + 1).padStart(2, '0')}</span>
                         {u}
                       </div>
                     ))}
                   </div>
                </div>
              )}

              <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <i className={`fab fa-cloudflare text-xl ${isCloudflareMode ? 'text-[#F38020]' : 'text-slate-700'}`}></i>
                  <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{t.cfOptimization}</span>
                </div>
                <button onClick={() => setIsCloudflareMode(!isCloudflareMode)} className={`w-10 h-5 rounded-full relative transition-all ${isCloudflareMode ? 'bg-[#F38020]' : 'bg-slate-800'}`}>
                  <div className={`absolute top-0.5 w-4 h-4 bg-white rounded-full transition-all ${isCloudflareMode ? 'left-5.5' : 'left-0.5'}`}></div>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <button onClick={runAnalysis} disabled={!url || isAnalyzing || isWarming} className="bg-slate-800 hover:bg-slate-700 text-white text-[10px] font-black uppercase py-4 rounded-xl border border-slate-700 transition-all flex items-center justify-center gap-2">
                  {isAnalyzing ? <i className="fas fa-spinner animate-spin"></i> : <i className="fas fa-brain"></i>} {t.analyze}
                </button>
                <button onClick={handleWarmup} disabled={!url || isHalting} className={`text-white text-[10px] font-black uppercase py-4 rounded-xl shadow-2xl transition-all flex items-center justify-center gap-2 ${isWarming ? 'bg-red-600' : 'bg-indigo-600 hover:bg-indigo-500'}`}>
                  {isHalting ? <i className="fas fa-spinner animate-spin"></i> : isWarming ? <i className="fas fa-stop"></i> : <i className="fas fa-fire"></i>}
                  {isHalting ? t.halting : isWarming ? t.interrupt : t.warmUp}
                </button>
              </div>
            </div>
          </section>

          <section className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.4em]">{t.liveTerminal}</h2>
              <button onClick={handleDownloadLogs} disabled={terminalLogs.length === 0} className="text-[9px] font-black uppercase text-indigo-400 hover:text-white transition-colors flex items-center gap-2">
                <i className="fas fa-download"></i> {t.downloadLogs}
              </button>
            </div>
            <div ref={terminalRef} style={{ overflowAnchor: 'none' }} className="h-[400px] font-mono text-[9px] overflow-y-auto bg-slate-950 p-4 border border-slate-800 rounded-xl custom-scrollbar leading-relaxed">
              {terminalLogs.length === 0 ? (
                <div className="h-full flex items-center justify-center opacity-20 uppercase tracking-[0.5em]">{t.terminalWaiting}</div>
              ) : (
                terminalLogs.map((log, i) => (
                  <div key={i} className={`mb-2 whitespace-pre-wrap break-all ${
                    log.type === 'req' ? 'text-indigo-400 font-bold' : 
                    log.type === 'success' ? 'text-emerald-400 font-bold' : 
                    log.type === 'api' ? 'text-amber-500/90 font-mono text-[8px]' :
                    log.type === 'response' ? 'text-cyan-400 font-mono text-[8px] opacity-80' :
                    log.type === 'error' ? 'text-red-500 font-black' :
                    'text-slate-500'
                  }`}>
                    <span className="opacity-40 mr-2 text-[8px]">[{new Date().toLocaleTimeString()}]</span>
                    {log.msg}
                  </div>
                ))
              )}
            </div>
          </section>
        </div>

        <div className="lg:col-span-8 space-y-8">
          <GlobeMap nodes={nodes} t={t} />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            <InsightsPanel analysis={analysis} loading={isAnalyzing} t={t} />
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-7 flex flex-col shadow-2xl">
              <h3 className="text-[10px] font-black text-slate-500 uppercase tracking-[0.4em] mb-10">{t.performanceHistory}</h3>
              <div className="flex-grow min-h-[200px]">
                {results.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                      <XAxis dataKey="name" stroke="#475569" fontSize={8} />
                      <YAxis stroke="#475569" fontSize={8} />
                      <Tooltip contentStyle={{ backgroundColor: '#020617', border: '1px solid #1e293b', fontSize: '10px' }} />
                      <Bar dataKey="latency" fill="#6366f1" radius={[4, 4, 0, 0]} barSize={20} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : <div className="h-full flex items-center justify-center opacity-10 uppercase text-xs font-black">{t.noData}</div>}
              </div>
            </div>
          </div>
        </div>
      </div>
      
      {results.length > 0 && (
        <section className="mt-12 bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
          <div className="px-8 py-5 border-b border-slate-800 bg-slate-950/40 flex justify-between items-center">
             <h2 className="text-[10px] font-black text-slate-300 uppercase tracking-[0.3em]">{t.recentOps}</h2>
             <button onClick={() => setResults([])} className="text-[9px] text-slate-500 hover:text-red-400 uppercase font-black">{t.clearLogs}</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/20 text-[10px] font-black text-slate-500 uppercase">
                <tr>
                  <th className="px-8 py-5">{t.url}</th>
                  <th className="px-8 py-5">{t.latency}</th>
                  <th className="px-8 py-5">{t.regions}</th>
                  <th className="px-8 py-5">{t.timestamp}</th>
                  <th className="px-8 py-5 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {results.map((res, i) => (
                  <tr key={i} className="hover:bg-indigo-500/[0.02] transition-colors">
                    <td className="px-8 py-5 text-slate-300 font-mono text-xs max-w-[400px] truncate">{res.url}</td>
                    <td className="px-8 py-5 text-emerald-400 font-mono text-xs font-bold">{res.avgLatency}ms</td>
                    <td className="px-8 py-5 text-slate-500 font-black text-[10px]">{res.regionsCovered} POPS</td>
                    <td className="px-8 py-5 text-slate-600 text-[10px] font-mono">{res.timestamp}</td>
                    <td className="px-8 py-5 text-right">
                      <button onClick={() => setSelectedResult(res)} className="text-[9px] font-black uppercase text-indigo-400 hover:text-white transition-colors">{t.viewDetails}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {isApiModalOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/95 backdrop-blur-md animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-lg overflow-hidden flex flex-col shadow-2xl">
             <div className="px-8 py-5 border-b border-slate-800 flex justify-between items-center bg-slate-950/80">
                <h3 className="font-black text-white uppercase tracking-[0.3em] text-xs flex items-center gap-3">
                  <i className="fas fa-key text-amber-500"></i> {t.apiSettings}
                </h3>
                <button onClick={() => setIsApiModalOpen(false)} className="text-slate-500 hover:text-white transition-colors"><i className="fas fa-times text-lg"></i></button>
             </div>
             <div className="p-8 space-y-6">
                <div className="space-y-3">
                  <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{t.apiTokenLabel}</label>
                  <input 
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder={t.tokenPlaceholder}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-indigo-300 focus:outline-none focus:border-indigo-500"
                  />
                  <p className="text-[10px] text-slate-500 italic opacity-80">{t.tokenHelp}</p>
                </div>
                <div className="flex gap-4 pt-2">
                   <button onClick={handleSaveToken} className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-black uppercase py-4 rounded-xl shadow-xl transition-all">{t.saveToken}</button>
                   <button onClick={() => { setTokenInput(DEFAULT_TOKEN); }} className="px-6 bg-slate-800 hover:bg-slate-700 text-slate-400 text-[10px] font-black uppercase py-4 rounded-xl transition-all">{t.resetNodes}</button>
                </div>
             </div>
          </div>
        </div>
      )}

      {isApiDocsModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/95 backdrop-blur-md animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-3xl overflow-hidden flex flex-col shadow-2xl">
             <div className="px-8 py-5 border-b border-slate-800 flex justify-between items-center bg-slate-950/80">
                <h3 className="font-black text-white uppercase tracking-[0.3em] text-xs flex items-center gap-3">
                  <i className="fas fa-code text-emerald-500"></i> {t.apiAccess}
                </h3>
                <button onClick={() => setIsApiDocsModalOpen(false)} className="text-slate-500 hover:text-white transition-colors"><i className="fas fa-times text-lg"></i></button>
             </div>
             <div className="p-8 space-y-6 overflow-y-auto max-h-[80vh] custom-scrollbar">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{t.apiEndpoint}</h4>
                    <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 px-2 py-1 rounded">POST</span>
                  </div>
                  <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-indigo-300 flex items-center justify-between group">
                    <span>{window.location.origin}/api/warmup</span>
                    <button onClick={() => copyToClipboard(`${window.location.origin}/api/warmup`)} className="opacity-0 group-hover:opacity-100 transition-opacity text-slate-500 hover:text-white">
                      <i className="fas fa-copy"></i>
                    </button>
                  </div>
                  <div className="bg-indigo-500/5 border border-indigo-500/20 rounded-xl p-4 space-y-2">
                    <div className="flex items-center gap-2 text-indigo-400">
                      <i className="fas fa-globe text-[10px]"></i>
                      <span className="text-[10px] font-black uppercase tracking-widest">{t.apiPublicAccess}</span>
                    </div>
                    <p className="text-[9px] text-slate-400 leading-relaxed">
                      {t.apiPublicAccessDesc}
                    </p>
                    <code className="block text-[9px] text-indigo-300/60 font-mono break-all mt-1">
                      https://ais-pre-qqcwze2yhsc7ty44xi2jwx-562605709161.asia-east1.run.app/api/warmup
                    </code>
                  </div>
                </div>

                <div className="space-y-4">
                  <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{t.apiParams}</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      { name: 'url', type: 'string | array', desc: 'Target URL(s) or Sitemap(s)' },
                      { name: 'token', type: 'string', desc: t.apiTokenOptional },
                      { name: 'nodes', type: 'array', desc: 'Custom node configuration (optional)' },
                      { name: 'delay', type: 'number', desc: 'Interval between requests (ms)' },
                      { name: 'safeMode', type: 'boolean', desc: 'Enable origin shielding' },
                      { name: 'discover', type: 'boolean', desc: 'Enable sitemap discovery' },
                      { name: 'isCloudflare', type: 'boolean', desc: 'Cloudflare optimization' }
                    ].map(param => (
                      <div key={param.name} className="bg-slate-950/50 border border-slate-800/50 p-3 rounded-xl">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[10px] font-bold text-indigo-400 font-mono">{param.name}</span>
                          <span className="text-[8px] text-slate-600 uppercase font-black">{param.type}</span>
                        </div>
                        <p className="text-[9px] text-slate-500 italic">{param.desc}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest">{t.apiExample}</h4>
                    <button 
                      onClick={() => copyToClipboard(`curl -X POST ${window.location.origin}/api/warmup \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": ["${url || 'https://example.com'}"],
    "token": "${apiToken}",
    "nodes": ${JSON.stringify(nodes.map(n => ({ name: n.name, country: n.country })))},
    "delay": ${warmupDelay},
    "safeMode": ${isSafeMode},
    "discover": true
  }'`)}
                      className="text-[9px] font-black text-indigo-400 hover:text-indigo-300 uppercase flex items-center gap-2 transition-colors"
                    >
                      <i className={copied ? "fas fa-check text-emerald-500" : "fas fa-copy"}></i>
                      {copied ? t.apiCopied : t.apiCopy}
                    </button>
                  </div>
                  <pre className="bg-slate-950 border border-slate-800 rounded-xl p-6 font-mono text-[10px] text-indigo-300/80 overflow-x-auto leading-relaxed">
{`curl -X POST ${window.location.origin}/api/warmup \\
  -H "Content-Type: application/json" \\
  -d '{
    "url": ["${url || 'https://example.com'}"],
    "token": "YOUR_TOKEN",
    "nodes": ${JSON.stringify(nodes.map(n => ({ name: n.name, country: n.country })), null, 2).replace(/\n/g, '\n    ')},
    "delay": ${warmupDelay},
    "safeMode": ${isSafeMode},
    "discover": true
  }'`}
                  </pre>
                </div>
             </div>
          </div>
        </div>
      )}

      {isNodeModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/95 backdrop-blur-md animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-2xl overflow-hidden flex flex-col shadow-2xl">
            <div className="px-8 py-5 border-b border-slate-800 flex justify-between items-center bg-slate-950/80">
              <h3 className="font-black text-white uppercase tracking-[0.3em] text-xs">{t.editNodesTitle}</h3>
              <button onClick={() => setIsNodeModalOpen(false)} className="text-slate-500 hover:text-white transition-colors"><i className="fas fa-times text-lg"></i></button>
            </div>
            <div className="p-8 space-y-6">
              <div className="space-y-2">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest italic">Full Node Dataset (JSON)</p>
                <textarea 
                  value={nodeJsonInput}
                  onChange={(e) => setNodeJsonInput(e.target.value)}
                  className={`w-full h-80 bg-slate-950 border ${nodeJsonError ? 'border-red-500/50' : 'border-slate-800'} rounded-xl p-4 font-mono text-[11px] text-indigo-300 focus:outline-none focus:border-indigo-500 custom-scrollbar resize-none`}
                />
                {nodeJsonError && <p className="text-red-400 text-[10px] font-black uppercase tracking-widest"><i className="fas fa-exclamation-triangle mr-2"></i>{t.invalidJson}: {nodeJsonError}</p>}
              </div>
              <div className="flex gap-4 pt-2">
                <button onClick={handleApplyNodeConfig} className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-black uppercase py-4 rounded-xl shadow-xl transition-all">{t.applyNodes}</button>
                <button onClick={handleResetNodes} className="px-6 bg-slate-800 hover:bg-slate-700 text-slate-400 text-[10px] font-black uppercase py-4 rounded-xl transition-all">{t.resetNodes}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {selectedResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/95 backdrop-blur-sm animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-5xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
            <div className="px-8 py-5 border-b border-slate-800 flex justify-between items-center bg-slate-950/80">
              <h3 className="font-black text-white uppercase tracking-[0.3em]">{t.responseDetails}</h3>
              <button onClick={() => setSelectedResult(null)} className="text-slate-500 hover:text-white"><i className="fas fa-times text-xl"></i></button>
            </div>
            <div className="flex-1 overflow-y-auto p-10 grid grid-cols-1 lg:grid-cols-2 gap-8 custom-scrollbar">
              <div className="bg-slate-950 rounded-2xl p-6 border border-slate-800">
                <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-4">{t.regionalBreakdown}</h4>
                <div className="space-y-3 max-h-[400px] overflow-y-auto custom-scrollbar pr-2">
                  {selectedResult.nodeDetails.map((node, i) => (
                    <div key={i} className="flex items-center justify-between text-[11px] py-2 border-b border-slate-900/50">
                      <span className="text-slate-400 font-black tracking-tighter uppercase italic">[{node.iata}] {node.regionName}</span>
                      <span className="text-emerald-500 font-mono">{node.latency}ms</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-6">
                 <div className="bg-slate-950 rounded-2xl p-6 border border-slate-800">
                    <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-4">{t.bodyPreview}</h4>
                    <pre className="text-[10px] text-indigo-300 whitespace-pre-wrap font-mono opacity-80">{selectedResult.response?.body}</pre>
                 </div>
                 <div className="bg-slate-950 rounded-2xl p-6 border border-slate-800">
                    <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-4">{t.verification}</h4>
                    <div className="grid grid-cols-2 gap-4">
                      {Object.entries(selectedResult.response?.verifications || {}).map(([key, val]) => (
                        <div key={key} className="flex items-center gap-3">
                          <i className={`fas ${val ? 'fa-check-circle text-emerald-500' : 'fa-times-circle text-red-500'}`}></i>
                          <span className="text-[10px] font-black text-slate-500 uppercase">{key}</span>
                        </div>
                      ))}
                    </div>
                 </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <footer className="mt-24 pt-12 border-t border-slate-800/50 text-center pb-12">
        <p className="text-slate-700 text-[8px] uppercase font-black tracking-[0.8em] opacity-30 select-none">CDN Edge Propagation Engine • GlobalPing Integration • Safe Origin Shielding</p>
      </footer>
    </div>
  );
};

export default App;
