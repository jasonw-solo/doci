// 打包应用图标：assets/app.ico（多尺寸）、assets/app-256.png（窗口图标）与
// installer/doci.ico（安装包图标）。
//
// PNG 由 assets/app-icon.svg 用浏览器渲染到 png/ 下，本工具只用标准库打包，
// 不引入图形依赖。
//
//	go run ./tools/genicon
package main

import (
	"bytes"
	"embed"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
)

//go:embed png/*.png
var pngFiles embed.FS

// sizes 由小到大；Windows 会按需挑选。
var sizes = []int{16, 24, 32, 48, 64, 128, 256}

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
		data, err := pngFiles.ReadFile(fmt.Sprintf("png/icon-%d.png", size))
		if err != nil {
			fmt.Fprintln(os.Stderr, "读取 PNG 失败:", err)
			os.Exit(1)
		}
		blobs[size] = data
	}
	ico := encodeICO(blobs, sizes)
	for _, out := range []string{
		"assets/app.ico",
		"installer/doci.ico",
		filepath.Join("assets", "app-256.png"),
	} {
		data := ico
		if out == filepath.Join("assets", "app-256.png") {
			data = blobs[256]
		}
		if err := os.WriteFile(out, data, 0o644); err != nil {
			fmt.Fprintln(os.Stderr, "写入失败:", err)
			os.Exit(1)
		}
	}
	fmt.Printf("assets/app.ico %d 字节，尺寸 %v\n", len(ico), sizes)
}
