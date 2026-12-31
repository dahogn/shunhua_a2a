// 交叉构建带依赖声明的 Connector 压缩包。
package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"debug/buildinfo"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"

	"shunhua/internal/i18n"
)

func main() {
	web := flag.Bool("web", false, i18n.Text("为控制台构建所有安装包", "Build all packages for the console"))
	version := flag.String("version", "", i18n.Text("本次构建的版本号或提交号", "Version or commit for this build"))
	target := flag.String("target", runtime.GOOS+"/"+runtime.GOARCH, i18n.Text("目标系统/架构", "Target operating system and architecture"))
	flag.Parse()
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	var err error
	if *web {
		err = packWeb(*version, "../apps/web/public/downloads/connector")
	} else {
		err = pack(*version, *target, "../output/connector-dist")
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func pack(version, target, output string) error {
	if len(version) > 64 ||
		!regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9-]*(\.[a-zA-Z0-9-]+)*$`).MatchString(version) ||
		!regexp.MustCompile(`^(windows|linux|darwin)/(amd64|arm64)$`).MatchString(target) {
		return errors.New(i18n.Text("请指定有效版本和目标，例如 -version pilot1 -target windows/amd64", "Specify a valid version and target, for example -version pilot1 -target windows/amd64."))
	}
	system, arch, _ := strings.Cut(target, "/")
	name := "shunhua-" + version + "-" + system + "-" + arch
	dest := filepath.Join(output, name)
	if _, err := os.Lstat(dest); !os.IsNotExist(err) {
		return fmt.Errorf(i18n.Text("请核对输出目录并使用新的版本号，无法创建 %s", "Could not create %s. Check the output directory and choose a new version."), dest)
	}
	if err := os.MkdirAll(output, 0755); err != nil {
		return err
	}
	work, err := os.MkdirTemp(output, ".building-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(work)
	executable := filepath.Join(work, "shunhua")
	if system == "windows" {
		executable += ".exe"
	}
	build := exec.Command("go", "build", "-mod=readonly", "-trimpath", "-buildvcs=false",
		"-ldflags=-X main.version="+version, "-o", executable, ".")
	build.Env = append(os.Environ(), "GOOS="+system, "GOARCH="+arch, "CGO_ENABLED=0",
		"GOWORK=off", "GOFLAGS=", "GOEXPERIMENT=")
	build.Stderr = os.Stderr
	if err := build.Run(); err != nil {
		return err
	}
	notices, err := licenses(executable, system, arch, build.Env)
	if err != nil {
		return err
	}
	binary, err := os.ReadFile(executable)
	if err != nil {
		return err
	}
	if err := os.Remove(executable); err != nil {
		return err
	}
	var data bytes.Buffer
	archive := zip.NewWriter(&data)
	for _, file := range []struct {
		name string
		mode os.FileMode
		body []byte
	}{
		{filepath.Base(executable), 0755, binary},
		{"THIRD-PARTY-NOTICES.txt", 0644, notices},
	} {
		header := zip.FileHeader{Name: file.name, Method: zip.Deflate}
		header.SetMode(file.mode)
		entry, err := archive.CreateHeader(&header)
		if err != nil {
			return err
		}
		if _, err = entry.Write(file.body); err != nil {
			return err
		}
	}
	if err := archive.Close(); err != nil {
		return err
	}
	filename := name + ".zip"
	digest := fmt.Sprintf("%x  %s\n", sha256.Sum256(data.Bytes()), filename)
	if err := os.WriteFile(filepath.Join(work, filename), data.Bytes(), 0644); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(work, "SHA256SUMS"), []byte(digest), 0644); err != nil {
		return err
	}
	if err := os.Rename(work, dest); err != nil {
		return err
	}
	fmt.Println(dest)
	fmt.Print(digest)
	return nil
}

// 以实际二进制的模块表为准，按目标系统收录各凭据库的许可。
func licenses(executable, system, arch string, env []string) ([]byte, error) {
	info, err := buildinfo.ReadFile(executable)
	if err != nil {
		return nil, err
	}
	// 打包程序和目标二进制可以由不同的工具链构建，按实际执行 go build 的环境读取声明。
	query := exec.Command("go", "env", "-json", "GOROOT", "GOVERSION")
	query.Env = env
	raw, err := query.Output()
	if err != nil {
		return nil, fmt.Errorf(i18n.Text("读取 Go 工具链信息失败: %w", "Could not read Go toolchain information: %w"), err)
	}
	var toolchain struct{ GOROOT, GOVERSION string }
	if json.Unmarshal(raw, &toolchain) != nil || !filepath.IsAbs(toolchain.GOROOT) || toolchain.GOVERSION != info.GoVersion {
		return nil, fmt.Errorf(i18n.Text("请核对目标二进制 %s 对应的 Go 工具链及其目录", "Check the Go toolchain for target binary version %s and its installation directory."), info.GoVersion)
	}
	var text bytes.Buffer
	appendFiles := func(dir string, names ...string) error {
		for _, name := range names {
			raw, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				return err
			}
			fmt.Fprintf(&text, "\n%s\n%s\n", name, raw)
		}
		return nil
	}
	fmt.Fprintf(&text, "Go runtime and standard library (including vendored Go packages) %s\n", info.GoVersion)
	if err := appendFiles(toolchain.GOROOT, "LICENSE", "PATENTS"); err != nil {
		return nil, err
	}
	// Go 标准库中还有单独授权的文件。相同授权文本只取一份。
	for _, note := range []struct{ file, start, end string }{
		{"runtime/memmove_amd64.s", "Copyright © 1994", "THE SOFTWARE."},
		{"math/log.go", "Copyright (C) 1993", "is preserved."},
		{"math/exp.go", "Copyright (C) 2004", "is preserved."},
		{"math/sin.go", "Cephes Math Library Release", "guarantee."},
		{"crypto/internal/fips140/edwards25519/scalar.go", "Copyright (c) 2015", "OF SUCH DAMAGE."},
	} {
		if arch != "amd64" && strings.HasSuffix(note.file, "_amd64.s") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(toolchain.GOROOT, "src", note.file))
		if err != nil {
			return nil, err
		}
		_, after, start := strings.Cut(string(raw), note.start)
		body, _, end := strings.Cut(after, note.end)
		if !start || !end {
			return nil, fmt.Errorf(i18n.Text("请核对 Go 工具链的版权声明 %s", "Check Go toolchain notice %s."), note.file)
		}
		fmt.Fprintf(&text, "\n%s\n%s\n", note.file, strings.ReplaceAll(note.start+body+note.end, "\n//", "\n"))
	}
	for _, dep := range info.Deps {
		if dep.Replace != nil {
			return nil, fmt.Errorf(i18n.Text("请核对替换模块 %s 的来源和许可", "Review the source and license of replacement module %s."), dep.Path)
		}
		list := exec.Command("go", "list", "-mod=readonly", "-m", "-f", "{{.Version}} {{.Dir}}", dep.Path)
		list.Env = env
		line, err := list.Output()
		if err != nil {
			return nil, fmt.Errorf(i18n.Text("读取模块 %s 失败: %w", "Could not read module %s: %w"), dep.Path, err)
		}
		version, dir, _ := strings.Cut(strings.TrimSpace(string(line)), " ")
		if version != dep.Version || !filepath.IsAbs(dir) {
			return nil, fmt.Errorf(i18n.Text("模块版本或路径无效: %s", "Invalid module version or path: %s"), dep.Path)
		}
		fmt.Fprintf(&text, "\n%s %s\n", dep.Path, dep.Version)
		switch dep.Path {
		case "github.com/coder/websocket":
			err = appendFiles(dir, "LICENSE.txt")
		case "github.com/zalando/go-keyring":
			err = appendFiles(dir, "LICENSE")
			if err == nil && system == "darwin" {
				if err = appendFiles(dir, "internal/shellescape/LICENSE"); err != nil {
					return nil, err
				}
				fmt.Fprintln(&text, "\nkeyring_darwin.go\nCopyright 2013 Google Inc. All Rights Reserved.")
				err = appendFiles("../apps/licenses", "Apache-2.0.txt")
			}
		case "golang.org/x/sys", "golang.org/x/term":
			err = appendFiles(dir, "LICENSE", "PATENTS")
		case "github.com/danieljoos/wincred", "github.com/godbus/dbus/v5", "golang.org/x/oauth2":
			err = appendFiles(dir, "LICENSE")
		default:
			return nil, fmt.Errorf(i18n.Text("请先核对新增依赖 %s 的许可与版权声明", "Review the license and copyright notice of new dependency %s first."), dep.Path)
		}
		if err != nil {
			return nil, err
		}
	}
	return text.Bytes(), nil
}
