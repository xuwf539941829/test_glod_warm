
import React, { useEffect, useRef, useState } from 'react';
import { RegionNode, NodeStatus } from '../types';

interface GlobeMapProps {
  nodes: RegionNode[];
  t: any;
}

// 简化版全球陆地轮廓数据 (经纬度多边形)
// 用于在球面上绘制基本的“地形”感
const WORLD_CONTINENTS = [
  // 北美
  [[-168, 72], [-155, 70], [-130, 70], [-100, 80], [-70, 70], [-55, 50], [-90, 30], [-110, 30], [-125, 50], [-168, 65]],
  // 南美
  [[-80, 10], [-40, -10], [-60, -55], [-80, -10], [-80, 10]],
  // 欧亚大陆
  [[10, 70], [50, 75], [100, 75], [150, 70], [170, 60], [120, 20], [80, 10], [40, 30], [0, 40], [-10, 60], [10, 70]],
  // 非洲
  [[0, 35], [35, 30], [50, 10], [35, -35], [10, -35], [-15, 5], [0, 35]],
  // 澳洲
  [[115, -15], [150, -15], [150, -40], [115, -40], [115, -15]],
  // 格陵兰
  [[-50, 80], [-20, 80], [-40, 60], [-50, 80]]
];

const GlobeMap: React.FC<GlobeMapProps> = ({ nodes, t }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rotationRef = useRef(0);
  const requestRef = useRef<number>(null);
  const mousePos = useRef({ x: 0, y: 0 });
  const [hoveredNode, setHoveredNode] = useState<any>(null);

  const GLOBE_RADIUS = 160;
  const PERSPECTIVE = 600;

  const getStatusColor = (status: NodeStatus) => {
    switch (status) {
      case NodeStatus.WARMING: return '#22d3ee';
      case NodeStatus.COMPLETED: return '#4ade80';
      case NodeStatus.FAILED: return '#f87171';
      default: return '#64748b';
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const render = () => {
      rotationRef.current += 0.005;
      const rotation = rotationRef.current;
      
      const { width, height } = canvas;
      const centerX = width / 2;
      const centerY = height / 2;

      ctx.clearRect(0, 0, width, height);

      // 1. 球体背景与阴影
      const gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, GLOBE_RADIUS);
      gradient.addColorStop(0, '#0f172a');
      gradient.addColorStop(0.85, '#111827');
      gradient.addColorStop(1, '#1e293b');
      
      ctx.beginPath();
      ctx.arc(centerX, centerY, GLOBE_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = gradient;
      ctx.fill();

      // 2. 绘制地形 (陆地多边形)
      ctx.save();
      // 使用 clip 确保陆地不超出球体边界
      ctx.beginPath();
      ctx.arc(centerX, centerY, GLOBE_RADIUS, 0, Math.PI * 2);
      ctx.clip();

      WORLD_CONTINENTS.forEach(points => {
        ctx.beginPath();
        let first = true;
        
        points.forEach(([lng, lat]) => {
          const radLat = (lat * Math.PI) / 180;
          const radLng = (lng * Math.PI) / 180 + rotation;

          const x3d = GLOBE_RADIUS * Math.cos(radLat) * Math.sin(radLng);
          const y3d = -GLOBE_RADIUS * Math.sin(radLat);
          const z3d = GLOBE_RADIUS * Math.cos(radLat) * Math.cos(radLng);

          // 仅在正面绘制地形线条以增强 3D 感，且透明度随深度变化
          if (z3d > -50) {
            const scale = PERSPECTIVE / (PERSPECTIVE - z3d);
            const px = centerX + x3d * scale;
            const py = centerY + y3d * scale;
            
            if (first) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
            first = false;
          }
        });

        ctx.closePath();
        ctx.fillStyle = 'rgba(79, 70, 229, 0.08)'; // 极淡的靛蓝色陆地填充
        ctx.fill();
        ctx.strokeStyle = 'rgba(99, 102, 241, 0.15)'; // 科技感轮廓线
        ctx.lineWidth = 1;
        ctx.stroke();
      });
      ctx.restore();

      // 3. 绘制大气发光与经纬网格
      ctx.beginPath();
      ctx.arc(centerX, centerY, GLOBE_RADIUS + 2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.2)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.lineWidth = 0.5;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.05)';
      for (let i = -75; i <= 75; i += 15) {
        const lat = (i * Math.PI) / 180;
        const r = GLOBE_RADIUS * Math.cos(lat);
        const y = centerY + GLOBE_RADIUS * Math.sin(lat);
        ctx.beginPath();
        ctx.ellipse(centerX, y, r, r * 0.15, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 4. 绘制节点投影与绘制
      let currentHover: any = null;
      const sortedNodes = nodes.map(node => {
        const radLat = (node.lat * Math.PI) / 180;
        const radLng = (node.lng * Math.PI) / 180 + rotation;

        const x3d = GLOBE_RADIUS * Math.cos(radLat) * Math.sin(radLng);
        const y3d = -GLOBE_RADIUS * Math.sin(radLat);
        const z3d = GLOBE_RADIUS * Math.cos(radLat) * Math.cos(radLng);

        const scale = PERSPECTIVE / (PERSPECTIVE - z3d);
        const screenX = centerX + x3d * scale;
        const screenY = centerY + y3d * scale;

        return { ...node, screenX, screenY, z3d, scale };
      }).sort((a, b) => a.z3d - b.z3d);

      sortedNodes.forEach(node => {
        const isFront = node.z3d > -10;
        const opacity = isFront ? Math.max(0.1, (node.z3d + GLOBE_RADIUS) / (GLOBE_RADIUS * 2)) : 0.05;
        
        ctx.globalAlpha = opacity;
        const color = getStatusColor(node.status);
        
        const size = Math.max(1.2, (node.status !== NodeStatus.IDLE ? 3 : 2) * node.scale);
        ctx.beginPath();
        ctx.arc(node.screenX, node.screenY, size, 0, Math.PI * 2);
        ctx.fillStyle = color;
        if (isFront && node.status !== NodeStatus.IDLE) {
          ctx.shadowBlur = 12;
          ctx.shadowColor = color;
        }
        ctx.fill();
        ctx.shadowBlur = 0;

        if (node.status === NodeStatus.WARMING && isFront) {
          const pulseSize = size * (1.8 + Math.sin(Date.now() / 150) * 0.6);
          ctx.beginPath();
          ctx.arc(node.screenX, node.screenY, pulseSize, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }

        if (isFront) {
          const dx = node.screenX - mousePos.current.x;
          const dy = node.screenY - mousePos.current.y;
          if (Math.sqrt(dx*dx + dy*dy) < 8) {
            currentHover = node;
          }
        }
      });

      ctx.globalAlpha = 1.0;
      setHoveredNode(currentHover);
      requestRef.current = requestAnimationFrame(render);
    };

    requestRef.current = requestAnimationFrame(render);
    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [nodes]);

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    mousePos.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  };

  return (
    <div 
      // Fix: Removed undefined containerRef
      className="relative w-full aspect-[16/9] bg-slate-950 rounded-3xl border border-slate-800 overflow-hidden shadow-2xl group cursor-crosshair"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => { mousePos.current = { x: -100, y: -100 }; }}
    >
      <div className="absolute inset-0 opacity-5 pointer-events-none" style={{ backgroundImage: 'radial-gradient(#4f46e5 0.5px, transparent 0.5px)', backgroundSize: '40px 40px' }}></div>
      
      <canvas 
        ref={canvasRef} 
        width={800} 
        height={450} 
        className="w-full h-full block"
      />

      {hoveredNode && (
        <div 
          className="absolute pointer-events-none bg-slate-900/90 border border-slate-700 px-4 py-2 rounded-xl text-[10px] z-50 backdrop-blur-md shadow-2xl animate-in fade-in zoom-in-95"
          style={{ left: hoveredNode.screenX + 15, top: hoveredNode.screenY - 20 }}
        >
          <div className="font-black text-white flex items-center gap-2">
            <span className="text-indigo-400">[{hoveredNode.iata}]</span> {hoveredNode.name}
          </div>
          {hoveredNode.latency && <div className="text-emerald-400 font-mono mt-0.5">{hoveredNode.latency}ms Latency</div>}
          <div className="mt-1 flex items-center gap-2">
            <div className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: getStatusColor(hoveredNode.status) }}></div>
            <span className="text-slate-500 uppercase font-bold tracking-tighter">{hoveredNode.status}</span>
          </div>
        </div>
      )}

      <div className="absolute bottom-6 left-8 flex flex-col gap-3 pointer-events-none">
        <div className="text-[10px] font-black text-slate-500 uppercase tracking-[0.3em] mb-1">Topography Simulation</div>
        <div className="flex gap-6">
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-slate-500"></div> 
            <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">{t.mapIdle}</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.6)]"></div> 
            <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">{t.mapWarming}</span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="w-2 h-2 rounded-full bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.6)]"></div> 
            <span className="text-[10px] font-black uppercase text-slate-400 tracking-wider">{t.mapCached}</span>
          </div>
        </div>
      </div>

      <div className="absolute top-6 right-8 text-right pointer-events-none">
        <div className="text-[10px] font-black text-indigo-500 uppercase tracking-[0.5em] italic">Vector Terrain Mapping</div>
        <div className="text-[8px] text-slate-600 uppercase font-bold mt-1 tracking-widest">Global Edge Seed Engine</div>
      </div>
    </div>
  );
};

export default GlobeMap;
