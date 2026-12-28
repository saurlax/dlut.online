export type Triangle = [number, number, number, number, number, number, number, number, number];
type Point = [number, number];

export type Plant = { x: number; depth: number; prototype: string; width: number; height: number; elevation?: number };
export type Building = {
  x: number; z: number; file: string; detail?: string; height: number; footprint: Point[]; holes?: Point[][];
};
export interface Catalog {
  width: number;
  height: number;
  spawn: Point;
  landmarks: [string, number, number][];
  blocked: number[];
  materials: string[];
  materialRuns: number[];
  buildings: Building[];
  floors?: Triangle[];
  collision?: Triangle[];
  terraces?: { x: number[]; z: number[]; height: number }[];
  lamps?: Point[];
  horizon?: { x: number; z: number; file: string };
  scenery?: { x: number; z: number; radius: number; file: string; surface?: string; castShadow?: boolean }[];
  groves: { x: number; z: number; file: string }[];
}

export async function request(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(response.status + " " + url);
  return response;
}

export async function read<T>(url: string): Promise<T> {
  return (await request(url)).json();
}
