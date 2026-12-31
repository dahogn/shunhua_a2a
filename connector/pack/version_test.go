package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"debug/buildinfo"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
)

func TestLocalPackage(t *testing.T) {
	t.Chdir("..")
	out := t.TempDir()
	target := runtime.GOOS + "/" + runtime.GOARCH
	for _, args := range [][2]string{{"", target}, {"../pilot", target}, {"pilot", "linux/../amd64"}} {
		if err := pack(args[0], args[1], out); err == nil {
			t.Fatal("允许了非法版本或路径")
		}
	}
	if err := pack("pilot.1", target, out); err != nil {
		t.Fatal(err)
	}
	name := "shunhua-pilot.1-" + runtime.GOOS + "-" + runtime.GOARCH
	read := func(file string) []byte {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(out, name, file))
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	raw := read(name + ".zip")
	sum := fmt.Sprintf("%x  %s.zip\n", sha256.Sum256(raw), name)
	if string(read("SHA256SUMS")) != sum {
		t.Fatal("压缩包与清单不符")
	}
	archive, err := zip.NewReader(bytes.NewReader(raw), int64(len(raw)))
	if err != nil || len(archive.File) != 2 {
		t.Fatal("分发包应只包含程序和声明", err)
	}
	bin := "shunhua"
	if runtime.GOOS == "windows" {
		bin += ".exe"
	}
	notices, err := fs.ReadFile(archive, "THIRD-PARTY-NOTICES.txt")
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range []string{"Go runtime", "Copyright 2009 The Go Authors", "Zalando SE", "Coder"} {
		if !bytes.Contains(notices, []byte(notice)) {
			t.Fatal("缺少版权声明", notice)
		}
	}
	binary, err := fs.ReadFile(archive, bin)
	if err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(out, bin)
	if err := os.WriteFile(exe, binary, 0755); err != nil {
		t.Fatal(err)
	}
	info, err := buildinfo.ReadFile(exe)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(notices, []byte("packages) "+info.GoVersion+"\n")) {
		t.Fatal("标准库声明须匹配可执行文件的构建版本")
	}
	cmd := exec.Command(exe, "--version")
	cmd.Env = append(os.Environ(), "SHUNHUA_PROFILE=invalid profile")
	version, err := cmd.Output()
	if err != nil || string(version) != "shunhua pilot.1 "+target+"\n" {
		t.Fatal("核对版本应与登录和凭据库无关", err)
	}
	if err := pack("pilot.1", target, out); err == nil || string(read("SHA256SUMS")) != sum {
		t.Fatal("分发目录不能覆盖")
	}
}
