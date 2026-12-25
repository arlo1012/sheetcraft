import { evaluateShapePresetAtDisplaySize } from "@sheetcraft/core/shape-presets";
import { tracePictureShapePath } from "../../shared/images/picture-shape-mask";
import {
  FLOWCHART_HEIGHT,
  FLOWCHART_WIDTH,
  type FlowchartDocument,
  type FlowchartNode,
} from "../flowcharts/flowchart-document";
import type { MindMapDocument, MindMapTopic } from "../mind-maps/mind-map-document";
import { layoutMindMap } from "../mind-maps/mind-map-layout";

function drawCenteredLines(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  lineHeight: number,
): void {
  const wrapped: string[] = [];
  for (const rawLine of text.split("\n")) {
    let current = "";
    for (const char of rawLine) {
      if (current && context.measureText(current + char).width > width) {
        wrapped.push(current);
        current = char;
      } else {
        current += char;
      }
    }
    wrapped.push(current);
  }
  const maxLines = Math.max(1, Math.floor(height / lineHeight));
  const visible = wrapped.slice(0, maxLines);
  const startY = y + Math.max(0, (height - visible.length * lineHeight) / 2) + lineHeight * 0.8;
  visible.forEach((line, index) => {
    context.fillText(line, x + width / 2, startY + index * lineHeight, Math.max(1, width));
  });
}

function mindMapFill(doc: MindMapDocument, topic: MindMapTopic, themeColor: string): string {
  return topic.fill || (topic.id === doc.root.id ? themeColor : "#ffffff");
}

function mindMapTextColor(fillColor: string): string {
  const [r = 255, g = 255, b = 255] = [1, 3, 5].map((i) => parseInt(fillColor.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 < 145 ? "#ffffff" : "#202a29";
}

export function paintMindMapPrint(
  context: CanvasRenderingContext2D,
  doc: MindMapDocument,
  width: number,
  height: number,
): void {
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  const layout = layoutMindMap(doc);
  const [vx = 0, vy = 0, vw = layout.width, vh = layout.height] = layout.viewBox
    .split(" ")
    .map(Number);
  const scale = Math.min(width / Math.max(1, vw), height / Math.max(1, vh));
  const offsetX = (width - vw * scale) / 2 - vx * scale;
  const offsetY = (height - vh * scale) / 2 - vy * scale;
  const themeColor = { green: "#158451", blue: "#286187", plum: "#7a476f" }[doc.theme];

  context.save();
  try {
    context.translate(offsetX, offsetY);
    context.scale(scale, scale);

    if (typeof Path2D === "function") {
      context.strokeStyle = themeColor;
      context.lineWidth = 2;
      for (const link of layout.links) {
        context.stroke(new Path2D(link.path));
      }
    }

    for (const box of layout.boxes) {
      const fill = mindMapFill(doc, box.topic, themeColor);
      const radius = doc.root.id === box.topic.id ? 20 : 4;
      context.fillStyle = fill;
      context.strokeStyle = themeColor;
      context.lineWidth = 1.6;
      if (typeof context.roundRect === "function") {
        context.beginPath();
        context.roundRect(box.x, box.y, box.width, box.height, radius);
        context.fill();
        context.stroke();
      } else {
        context.fillRect(box.x, box.y, box.width, box.height);
        context.strokeRect(box.x, box.y, box.width, box.height);
      }
      const fontSize = box.topic.fontSize ?? 15;
      const bold = box.topic.bold ?? box.topic.id === doc.root.id;
      context.fillStyle = mindMapTextColor(fill);
      context.font = `${bold ? 700 : 400} ${fontSize}px sans-serif`;
      context.textAlign = "center";
      drawCenteredLines(
        context,
        box.topic.text,
        box.x + 8,
        box.y,
        Math.max(1, box.width - 16),
        box.height,
        fontSize * 1.25,
      );
    }
  } finally {
    context.restore();
  }
}

function flowchartAnchor(
  node: FlowchartNode,
  dx: number,
  dy: number,
  sites: readonly { position: { x: number; y: number } }[],
): { x: number; y: number } {
  if (sites.length) {
    const angle = Math.atan2(dy, dx);
    const distance = (pos: { x: number; y: number }) =>
      1 - Math.cos(Math.atan2(pos.y - node.height / 2, pos.x - node.width / 2) - angle);
    const site = sites.reduce((best, next) =>
      distance(next.position) < distance(best.position) ? next : best,
    ).position;
    return { x: node.x + site.x, y: node.y + site.y };
  }
  const horizontal = Math.abs(dx) * node.height >= Math.abs(dy) * node.width;
  return {
    x: node.x + node.width / 2 + (horizontal ? (Math.sign(dx) * node.width) / 2 : 0),
    y: node.y + node.height / 2 + (horizontal ? 0 : (Math.sign(dy) * node.height) / 2),
  };
}

function paintArrowhead(
  context: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
): void {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const size = 7;
  context.fillStyle = "#476575";
  context.beginPath();
  context.moveTo(to.x, to.y);
  context.lineTo(
    to.x - size * Math.cos(angle - Math.PI / 6),
    to.y - size * Math.sin(angle - Math.PI / 6),
  );
  context.lineTo(
    to.x - size * Math.cos(angle + Math.PI / 6),
    to.y - size * Math.sin(angle + Math.PI / 6),
  );
  context.closePath();
  context.fill();
}

export function paintFlowchartPrint(
  context: CanvasRenderingContext2D,
  doc: FlowchartDocument,
  width: number,
  height: number,
): void {
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  const scale = Math.min(width / FLOWCHART_WIDTH, height / FLOWCHART_HEIGHT);
  const offsetX = (width - FLOWCHART_WIDTH * scale) / 2;
  const offsetY = (height - FLOWCHART_HEIGHT * scale) / 2;

  const evaluated = new Map(
    doc.nodes.map((node) => [
      node.id,
      evaluateShapePresetAtDisplaySize({ preset: node.preset }, node.width, node.height),
    ]),
  );
  const byId = new Map(doc.nodes.map((node) => [node.id, node]));

  context.save();
  try {
    context.translate(offsetX, offsetY);
    context.scale(scale, scale);

    for (const edge of doc.edges) {
      const from = byId.get(edge.from);
      const to = byId.get(edge.to);
      if (!from || !to) continue;
      const fontSize = Math.min(from.fontSize ?? 14, to.fontSize ?? 14);
      let points: { x: number; y: number }[];
      let labelPos: { x: number; y: number };
      if (edge.route) {
        const site = (node: FlowchartNode, p: { x: number; y: number }) => ({
          x: node.x + p.x * node.width,
          y: node.y + p.y * node.height,
        });
        points = [site(from, edge.route.start), ...edge.route.bends, site(to, edge.route.end)];
        const mid = Math.floor((points.length - 1) / 2);
        const a = points[mid]!;
        const b = points[mid + 1]!;
        labelPos = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - fontSize * 0.4 };
      } else if (from === to) {
        const x = from.x + from.width;
        const y = from.y + from.height / 2;
        points = [
          { x, y },
          { x: x + 18, y },
          { x: x + 18, y: y - from.height / 2 - 12 },
          { x: from.x + from.width / 2, y: y - from.height / 2 - 12 },
          { x: from.x + from.width / 2, y: from.y },
        ];
        labelPos = { x, y: from.y - 16 };
      } else {
        const dx = to.x + to.width / 2 - from.x - from.width / 2;
        const dy = to.y + to.height / 2 - from.y - from.height / 2;
        const start = flowchartAnchor(from, dx, dy, evaluated.get(from.id)?.connectionSites ?? []);
        const end = flowchartAnchor(to, -dx, -dy, evaluated.get(to.id)?.connectionSites ?? []);
        points = [start, end];
        labelPos = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 - 6 };
      }

      context.strokeStyle = "#476575";
      context.lineWidth = 2 * Math.min(1, fontSize / 14);
      context.beginPath();
      points.forEach((p, index) => {
        if (index === 0) context.moveTo(p.x, p.y);
        else context.lineTo(p.x, p.y);
      });
      context.stroke();
      if (points.length >= 2) paintArrowhead(context, points.at(-2)!, points.at(-1)!);

      if (edge.label) {
        context.fillStyle = "#202124";
        context.font = `${fontSize}px sans-serif`;
        context.textAlign = "center";
        context.fillText(edge.label, labelPos.x, labelPos.y);
      }
    }

    for (const node of doc.nodes) {
      const shape = evaluated.get(node.id);
      if (!shape) continue;
      context.save();
      context.translate(node.x, node.y);
      context.fillStyle = node.fill ?? "#e7f2fa";
      context.strokeStyle = "#456780";
      context.lineWidth = Math.min(2, (node.fontSize ?? 16) / 8);
      for (const path of shape.paths) {
        context.beginPath();
        tracePictureShapePath(context, path);
        if (path.filled) context.fill();
        if (path.stroke) context.stroke();
      }
      const fontSize = node.fontSize ?? 16;
      context.fillStyle = node.color ?? "#202124";
      context.font = `${fontSize}px sans-serif`;
      context.textAlign = "center";
      drawCenteredLines(
        context,
        node.text,
        node.width * 0.1,
        node.height * 0.08,
        Math.max(1, node.width * 0.8),
        Math.max(1, node.height * 0.84),
        fontSize * 1.2,
      );
      context.restore();
    }
  } finally {
    context.restore();
  }
}
