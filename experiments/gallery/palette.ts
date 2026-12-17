import sharp from 'sharp'

type RGB = [number, number, number]
const minDistanceSquared = (2 + 4 + 3) * 6 ** 2
function distance(a: RGB, b: RGB) {
  return 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2
}

export async function measurePalette(png: Buffer) {
  const pixels = await sharp(png)
    .resize(96, 96, { fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer()
  const samples: RGB[] = []
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] >= 128) samples.push([pixels[i], pixels[i + 1], pixels[i + 2]])
  }
  if (!samples.length) return []
  // Split the cluster with the greatest total error, then refine all centers together.
  let centers = [samples[0]]
  let groups: RGB[][] = []
  for (let n = 1; n <= 6; n++) {
    for (let pass = 0; pass < 6; pass++) {
      groups = centers.map(() => [])
      for (const p of samples) {
        let nearest = 0
        for (let j = 1; j < centers.length; j++) {
          if (distance(p, centers[j]) < distance(p, centers[nearest])) nearest = j
        }
        groups[nearest].push(p)
      }
      groups = groups.filter((g) => g.length)
      centers = groups.map((g) => {
        const average = (i: number) => g.reduce((sum, p) => sum + p[i], 0) / g.length
        return [average(0), average(1), average(2)]
      })
    }
    if (n === 6) break
    const errors = groups.map((g, i) => g.reduce((sum, p) => sum + distance(p, centers[i]), 0))
    const index = errors.indexOf(Math.max(...errors))
    const center = centers[index]
    const seed = groups[index].reduce((a, b) => (distance(a, center) > distance(b, center) ? a : b))
    if (distance(seed, center) < minDistanceSquared) break
    centers.push(seed)
  }
  return groups
    .map((g, i) => ({
      hex: '#' + Buffer.from(centers[i].map(Math.round)).toString('hex'),
      ratio: g.length / samples.length,
    }))
    .sort((a, b) => b.ratio - a.ratio)
}
