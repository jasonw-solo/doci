// 生成应用图标：assets/app.ico（多尺寸）+ assets/app-256.png（预览用）。
// 纯标准库绘制，避免为了一个图标引入图形依赖。
//
//	go run ./tools/genicon
package main

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

const ss = 4 // 每个像素 4x4 超采样，拿到平滑边缘

var sizes = []int{16, 24, 32, 48, 64, 128, 256}

type rgb struct{ r, g, b float64 }

func (c rgb) mix(o rgb, t float64) rgb {
	return rgb{c.r + (o.r-c.r)*t, c.g + (o.g-c.g)*t, c.b + (o.b-c.b)*t}
}

func hex(s string) rgb {
	var v uint32
	fmt.Sscanf(s, "%06x", &v)
	return rgb{float64(v>>16&0xff) / 255, float64(v>>8&0xff) / 255, float64(v&0xff) / 255}
}

var (
	bgTop    = hex("3b82f6")
	bgBottom = hex("12306b")
	paper    = hex("f8fafc")
	paperDim = hex("dbe3f0")
	ink      = hex("8fa0b8")
	accent   = hex("2563eb")
)

// rounded 判断点是否落在圆角矩形内（坐标系 0..1）。
func rounded(x, y, x0, y0, x1, y1, r float64) bool {
	if x < x0 || x > x1 || y < y0 || y > y1 {
		return false
	}
	cx := math.Min(math.Max(x, x0+r), x1-r)
	cy := math.Min(math.Max(y, y0+r), y1-r)
	dx, dy := x-cx, y-cy
	return dx*dx+dy*dy <= r*r
}

// docShape 文档轮廓：左上右下圆角，右上切角。
func docShape(x, y float64) bool {
	const x0, y0, x1, y1, r, cut = 0.25, 0.18, 0.75, 0.82, 0.05, 0.15
	if !rounded(x, y, x0, y0, x1, y1, r) {
		return false
	}
	if x > x1-cut && y < y0+cut && (x-(x1-cut))+(y-(y0+cut)) > 0 {
		return false // 右上角被切掉
	}
	return true
}

func inBar(x, y, x0, x1, y0, h float64) bool {
	return rounded(x, y, x0, y0, x1, y0+h, h/2)
}

func sample(x, y float64) (rgb, bool) {
	if !rounded(x, y, 0.02, 0.02, 0.98, 0.98, 0.23) {
		return rgb{}, false
	}
	bg := bgTop.mix(bgBottom, math.Min(math.Max(y, 0), 1))
	if !docShape(x, y) {
		return bg, true
	}
	// 折角内的高光三角
	if x > 0.75-0.15 && y < 0.18+0.15 && (x-(0.75-0.15)) > (y-0.18) {
		return paperDim.mix(ink, 0.25), true
	}
	if inBar(x, y, 0.33, 0.67, 0.36, 0.038) ||
		inBar(x, y, 0.33, 0.67, 0.47, 0.038) ||
		inBar(x, y, 0.33, 0.58, 0.58, 0.038) {
		return ink, true
	}
	if inBar(x, y, 0.33, 0.67, 0.70, 0.055) {
		return accent, true
	}
	return paper, true
}

func render(size int) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, size, size))
	s := float64(size)
	n := float64(ss * ss)
	for py := 0; py < size; py++ {
		for px := 0; px < size; px++ {
			var sum rgb
			var cov float64
			for sy := 0; sy < ss; sy++ {
				for sx := 0; sx < ss; sx++ {
					x := (float64(px) + (float64(sx)+0.5)/ss) / s
					y := (float64(py) + (float64(sy)+0.5)/ss) / s
					c, ok := sample(x, y)
					if !ok {
						continue
					}
					sum.r += c.r
					sum.g += c.g
					sum.b += c.b
					cov++
				}
			}
			if cov == 0 {
				continue
			}
			img.SetNRGBA(px, py, color.NRGBA{
				R: clamp8(sum.r / cov * 255),
				G: clamp8(sum.g / cov * 255),
				B: clamp8(sum.b / cov * 255),
				A: clamp8(cov / n * 255),
			})
		}
	}
	return img
}

func clamp8(v float64) uint8 {
	if v <= 0 {
		return 0
	}
	if v >= 255 {
		return 255
	}
	return uint8(math.Round(v))
}

func encodeICO(images map[int][]byte, order []int) []byte {
	var buf bytes.Buffer
	binary.Write(&buf, binary.LittleEndian, uint16(0))          // reserved
	binary.Write(&buf, binary.LittleEndian, uint16(1))          // type: icon
	binary.Write(&buf, binary.LittleEndian, uint16(len(order))) // count
	offset := 6 + 16*len(order)
	for _, size := range order {
		data := images[size]
		b := byte(size)
		if size >= 256 {
			b = 0
		}
		buf.Write([]byte{b, b, 0, 0})
		binary.Write(&buf, binary.LittleEndian, uint16(1))  // planes
		binary.Write(&buf, binary.LittleEndian, uint16(32)) // bit count
		binary.Write(&buf, binary.LittleEndian, uint32(len(data)))
		binary.Write(&buf, binary.LittleEndian, uint32(offset))
		offset += len(data)
	}
	for _, size := range order {
		buf.Write(images[size])
	}
	return buf.Bytes()
}

func main() {
	blobs := make(map[int][]byte, len(sizes))
	for _, size := range sizes {
		var buf bytes.Buffer
		if err := png.Encode(&buf, render(size)); err != nil {
			fmt.Fprintln(os.Stderr, "编码 PNG 失败:", err)
			os.Exit(1)
		}
		blobs[size] = buf.Bytes()
	}
	// 小尺寸优先排前面，Windows 会按需挑选。
	order := []int{16, 24, 32, 48, 64, 128, 256}
	ico := encodeICO(blobs, order)
	if err := os.WriteFile("assets/app.ico", ico, 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "写入 app.ico 失败:", err)
		os.Exit(1)
	}
	if err := os.WriteFile(filepath.Join("assets", "app-256.png"), blobs[256], 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "写入 app-256.png 失败:", err)
		os.Exit(1)
	}
	fmt.Printf("assets/app.ico %d 字节，尺寸 %v\n", len(ico), order)
}
