
export enum NodeStatus {
  IDLE = 'IDLE',
  WARMING = 'WARMING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED'
}

export interface NodeDetail {
  regionName: string;
  iata: string;
  latency: number;
  rayId: string;
  server: string;
}

export interface RegionNode {
  id: string;
  iata: string;
  name: string;
  country: string; // Added to support GlobalPing API
  lat: number;
  lng: number;
  status: NodeStatus;
  latency?: number;
  log?: string;
}

export interface WarmupResult {
  url: string;
  timestamp: string;
  avgLatency: number;
  successRate: number;
  regionsCovered: number;
  nodeDetails: NodeDetail[];
  response?: {
    status: number;
    statusText: string;
    headers: Record<string, string>;
    body: string;
    rawExchange: string;
    verifications: {
      status: boolean;
      cache: boolean;
      latency: boolean;
      cdn: boolean;
    };
  };
}

export interface CacheAnalysis {
  recommendations: string[];
  priorityUrls: string[];
  detectedTech: string;
  cacheScore: number;
}
