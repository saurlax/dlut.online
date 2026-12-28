package main

import "math"

// Keep the player box and separating axes in sync with src/world/collision.ts.
const (
	bodyRadius = .24
	binSize    = 4
)

type triangle [9]float64
type collisionMesh struct {
	columns int
	bins    map[int][]*triangle
}

func indexMesh(faces []triangle, width, height int) collisionMesh {
	if len(faces) == 0 {
		return collisionMesh{}
	}
	columns, rows := (width+binSize-1)/binSize, (height+binSize-1)/binSize
	m := collisionMesh{columns, make(map[int][]*triangle)}
	for i := range faces {
		t := &faces[i]
		left := max(0, int(math.Floor((min(t[0], t[3], t[6])-bodyRadius)/binSize)))
		right := min(columns-1, int(math.Floor((max(t[0], t[3], t[6])+bodyRadius)/binSize)))
		top := max(0, int(math.Floor((min(t[1], t[4], t[7])-bodyRadius)/binSize)))
		bottom := min(rows-1, int(math.Floor((max(t[1], t[4], t[7])+bodyRadius)/binSize)))
		for row := top; row <= bottom; row++ {
			for col := left; col <= right; col++ {
				key := row*columns + col
				m.bins[key] = append(m.bins[key], t)
			}
		}
	}
	return m
}

func (m collisionMesh) hits(x, z, foot float64) bool {
	for _, t := range m.bins[int(z/binSize)*m.columns+int(x/binSize)] {
		if t.intersects(x, z, foot) {
			return true
		}
	}
	return false
}

func (t *triangle) intersects(x, z, foot float64) bool {
	ax, az, ay, bx, bz, by, cx, cz, cy := t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8]
	if x+bodyRadius <= min(ax, bx, cx) || x-bodyRadius >= max(ax, bx, cx) ||
		z+bodyRadius <= min(az, bz, cz) || z-bodyRadius >= max(az, bz, cz) ||
		foot+.32 >= max(ay, by, cy) || foot+1.95 <= min(ay, by, cy) {
		return false
	}
	separates := func(u, v, w float64) bool {
		center := x*u + z*v + (foot+1.135)*w
		extent := bodyRadius*(math.Abs(u)+math.Abs(v)) + .815*math.Abs(w)
		a, b, c := ax*u+az*v+ay*w, bx*u+bz*v+by*w, cx*u+cz*v+cy*w
		return center+extent < min(a, b, c) || center-extent > max(a, b, c)
	}
	edge := func(u, v, w float64) bool {
		return separates(0, w, -v) || separates(-w, 0, u) || separates(v, -u, 0)
	}
	u, v, w, p, q, r := bx-ax, bz-az, by-ay, cx-ax, cz-az, cy-ay
	return !separates(v*r-w*q, w*p-u*r, u*q-v*p) && !edge(u, v, w) && !edge(p, q, r) && !edge(cx-bx, cz-bz, cy-by)
}
