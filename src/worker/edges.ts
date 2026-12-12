/**
 * 特征边夹角阈值（度）：两面法线夹角超过该阈值的边视为特征边。
 * 阈值越大边越稀疏，仅保留更明显的折痕/轮廓；默认 30° 适配 CAD 模型。
 */
export const DEFAULT_FEATURE_EDGE_THRESHOLD_DEG = 30;

export type FeatureEdgePayload = {
  positions: Float32Array;
  thresholdAngleDeg: number;
};

type Vec3 = [number, number, number];

type EdgeData = {
  index0: number;
  index1: number;
  normal: Vec3;
} | null;

// 与 three EdgesGeometry 一致：按 4 位小数量化顶点坐标作为边的哈希
const PRECISION_POINTS = 4;
const PRECISION = 10 ** PRECISION_POINTS;

function hashVertex(positions: Float32Array, index: number): string {
  const offset = index * 3;
  return `${Math.round(positions[offset] * PRECISION)},${Math.round(
    positions[offset + 1] * PRECISION,
  )},${Math.round(positions[offset + 2] * PRECISION)}`;
}

/** 等价于 three Triangle.getNormal：(c - b) × (a - b)，零长度时返回零向量 */
function computeTriangleNormal(
  positions: Float32Array,
  ia: number,
  ib: number,
  ic: number,
): Vec3 {
  const ia3 = ia * 3;
  const ib3 = ib * 3;
  const ic3 = ic * 3;

  const cbx = positions[ic3] - positions[ib3];
  const cby = positions[ic3 + 1] - positions[ib3 + 1];
  const cbz = positions[ic3 + 2] - positions[ib3 + 2];
  const abx = positions[ia3] - positions[ib3];
  const aby = positions[ia3 + 1] - positions[ib3 + 1];
  const abz = positions[ia3 + 2] - positions[ib3 + 2];

  const nx = cby * abz - cbz * aby;
  const ny = cbz * abx - cbx * abz;
  const nz = cbx * aby - cby * abx;
  const lengthSq = nx * nx + ny * ny + nz * nz;
  if (lengthSq === 0) return [0, 0, 0];

  const invLength = 1 / Math.sqrt(lengthSq);
  return [nx * invLength, ny * invLength, nz * invLength];
}

function pushVertex(
  vertices: number[],
  positions: Float32Array,
  index: number,
): void {
  const offset = index * 3;
  vertices.push(
    positions[offset],
    positions[offset + 1],
    positions[offset + 2],
  );
}

/**
 * 移植 three r187 EdgesGeometry：按量化后的顶点坐标配对有向边，
 * 相邻面法线夹角超过阈值时输出该边，未配对的边（边界边）也会输出。
 *
 * @param rawPositions 顶点坐标（itemSize = 3）
 * @param rawIndices 三角形索引；省略时按顶点顺序组成三角形
 * @param thresholdAngleDeg 特征边夹角阈值（度）
 */
export function buildFeatureEdgePositions(
  rawPositions: Float32Array,
  rawIndices?: ArrayLike<number>,
  thresholdAngleDeg = DEFAULT_FEATURE_EDGE_THRESHOLD_DEG,
): FeatureEdgePayload {
  const thresholdDot = Math.cos((Math.PI / 180) * thresholdAngleDeg);
  const indexCount = rawIndices
    ? rawIndices.length
    : Math.floor(rawPositions.length / 3);

  const edgeData = new Map<string, EdgeData>();
  const vertices: number[] = [];

  for (let i = 0; i < indexCount; i += 3) {
    const ia = rawIndices ? rawIndices[i] : i;
    const ib = rawIndices ? rawIndices[i + 1] : i + 1;
    const ic = rawIndices ? rawIndices[i + 2] : i + 2;

    const hashes = [hashVertex(rawPositions, ia), hashVertex(rawPositions, ib), hashVertex(rawPositions, ic)];

    // 与 three 一致：量化后重合的顶点构成退化三角形，直接跳过
    if (hashes[0] === hashes[1] || hashes[1] === hashes[2] || hashes[2] === hashes[0]) {
      continue;
    }

    const normal = computeTriangleNormal(rawPositions, ia, ib, ic);
    const indices = [ia, ib, ic];

    for (let j = 0; j < 3; j++) {
      const jNext = (j + 1) % 3;
      const vecHash0 = hashes[j];
      const vecHash1 = hashes[jNext];
      const hash = `${vecHash0}_${vecHash1}`;
      const reverseHash = `${vecHash1}_${vecHash0}`;

      const sibling = edgeData.get(reverseHash);
      if (sibling) {
        const dot =
          normal[0] * sibling.normal[0] +
          normal[1] * sibling.normal[1] +
          normal[2] * sibling.normal[2];
        if (dot <= thresholdDot) {
          const v0 = indices[j];
          const v1 = indices[jNext];
          pushVertex(vertices, rawPositions, v0);
          pushVertex(vertices, rawPositions, v1);
        }
        edgeData.set(reverseHash, null);
      } else if (!edgeData.has(hash)) {
        edgeData.set(hash, {
          index0: indices[j],
          index1: indices[jNext],
          normal,
        });
      }
    }
  }

  // 未匹配边与 three 一样作为边界边输出
  for (const edge of edgeData.values()) {
    if (!edge) continue;
    pushVertex(vertices, rawPositions, edge.index0);
    pushVertex(vertices, rawPositions, edge.index1);
  }

  return {
    positions: new Float32Array(vertices),
    thresholdAngleDeg,
  };
}
