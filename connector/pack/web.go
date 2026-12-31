package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
)

// 相同源码与工具链共用版本号，不依赖 Docker 上下文中有 Git 仓库。
func webVersion() (string, error) {
	hash := sha256.New()
	fmt.Fprintln(hash, runtime.Version())
	err := fs.WalkDir(os.DirFS("."), ".", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() || strings.HasSuffix(path, "_test.go") ||
			!(strings.HasSuffix(path, ".go") || path == "go.mod" || path == "go.sum") {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		fmt.Fprintf(hash, "%s\x00%x\n", path, sha256.Sum256(data))
		return nil
	})
	return fmt.Sprintf("web-%x", hash.Sum(nil)[:8]), err
}

func packWeb(version, output string) error {
	if version == "" {
		var err error
		version, err = webVersion()
		if err != nil {
			return err
		}
	}
	work, err := os.MkdirTemp("", "shunhua-pack-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	sums := map[string]string{}
	for _, system := range []string{"windows", "darwin", "linux"} {
		for _, arch := range []string{"amd64", "arm64"} {
			target := system + "-" + arch
			if err := pack(version, system+"/"+arch, work); err != nil {
				return err
			}
			name := "shunhua-" + version + "-" + target
			dir := filepath.Join(work, name)
			sum, err := os.ReadFile(filepath.Join(dir, "SHA256SUMS"))
			if err != nil {
				return err
			}
			sums[target], _, _ = strings.Cut(string(sum), " ")
			dest := filepath.Join(output, name)
			if err := os.CopyFS(dest, os.DirFS(dir)); err != nil {
				// 本地重复构建可以复用同一版本，禁止覆盖内容不同的包。
				existing, readErr := os.ReadFile(filepath.Join(dest, name+".zip"))
				list, listErr := os.ReadFile(filepath.Join(dest, "SHA256SUMS"))
				if !os.IsExist(err) || readErr != nil || listErr != nil ||
					string(list) != string(sum) || fmt.Sprintf("%x", sha256.Sum256(existing)) != sums[target] {
					return err
				}
			}
		}
	}
	// 最后发布索引，避免中途失败时向用户提供不完整的下载列表。
	index, err := json.Marshal(map[string]any{"version": version, "sha256": sums})
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(output, "index.json"), index, 0644)
}
