type Point = [number, number];

export type Plant = { x: number; depth: number; prototype: string; width: number; height: number };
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
