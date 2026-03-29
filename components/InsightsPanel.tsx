
import React from 'react';
import { CacheAnalysis } from '../types';

interface InsightsPanelProps {
  analysis: CacheAnalysis | null;
  loading: boolean;
  t: any;
}

const InsightsPanel: React.FC<InsightsPanelProps> = ({ analysis, loading, t }) => {
  if (loading) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 animate-pulse">
        <div className="h-6 w-48 bg-slate-800 rounded mb-4"></div>
        <div className="space-y-3">
          <div className="h-4 w-full bg-slate-800 rounded"></div>
          <div className="h-4 w-5/6 bg-slate-800 rounded"></div>
          <div className="h-4 w-4/6 bg-slate-800 rounded"></div>
        </div>
      </div>
    );
  }

  if (!analysis) {
    return (
      <div className="bg-slate-900/50 border border-dashed border-slate-800 rounded-xl p-10 flex flex-col items-center justify-center text-slate-500">
        <i className="fas fa-microchip text-3xl mb-3 opacity-20"></i>
        <p className="text-sm">{t.runAnalysisPrompt}</p>
      </div>
    );
  }

  const isCloudflare = analysis.detectedTech.toLowerCase().includes('cloudflare') || analysis.recommendations.some(r => r.toLowerCase().includes('cloudflare'));

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 overflow-hidden relative">
      <div className="absolute top-0 right-0 p-4 opacity-5 pointer-events-none">
        <i className="fas fa-brain text-7xl"></i>
      </div>

      <div className="flex justify-between items-start mb-6">
        <div>
          <h3 className="text-lg font-bold text-indigo-400 flex items-center gap-2">
            <i className="fas fa-sparkles"></i> {t.aiInsights}
            {isCloudflare && (
              <span className="ml-2 px-2 py-0.5 bg-[#F38020]/20 text-[#F38020] text-[10px] rounded border border-[#F38020]/30 uppercase font-black">
                Cloudflare
              </span>
            )}
          </h3>
          <p className="text-xs text-slate-400 mt-1">{t.optimizationStrategy}</p>
        </div>
        <div className="bg-slate-800 px-3 py-1 rounded-full text-xs font-mono text-cyan-400 border border-slate-700">
          {t.score}: {analysis.cacheScore}/100
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div>
          <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">{t.detectedPlatform}</h4>
          <p className="text-sm font-medium mb-4">{analysis.detectedTech}</p>
          
          <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">{t.priorityRoutes}</h4>
          <ul className="space-y-2">
            {analysis.priorityUrls.slice(0, 4).map((url, i) => (
              <li key={i} className="text-xs bg-slate-800/50 border border-slate-800 p-2 rounded truncate hover:text-cyan-400 transition-colors">
                {url}
              </li>
            ))}
          </ul>
        </div>

        <div>
          <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3">{t.recommendations}</h4>
          <div className="space-y-3">
            {analysis.recommendations.map((rec, i) => (
              <div key={i} className="flex gap-3">
                <div className="mt-1">
                  <i className="fas fa-circle-check text-green-500/80 text-[10px]"></i>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{rec}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default InsightsPanel;
