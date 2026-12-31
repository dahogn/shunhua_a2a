package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"shunhua/internal/i18n"
)

const (
	localCardPath  = "/.well-known/agent-card.json"
	localCardLimit = 512 << 10
)

type localService struct {
	CardURL, RPCURL, Name, Version string
	Card                           json.RawMessage
	auth                           *localAuth
}

var (
	errLocalOrigin = errors.New(i18n.Text("请使用带端口的 HTTP 或 HTTPS 回环根地址，如 http://localhost:8000", "Use an HTTP or HTTPS loopback origin with a port, such as http://localhost:8000."))
	errLocalRPC    = errors.New(i18n.Text("首个接口须为同一回环地址和端口的 A2A 1.0 JSON-RPC，路径只允许普通字符", "The first interface must use A2A 1.0 JSON-RPC on the same loopback address and port with a plain path."))
	localSegment   = regexp.MustCompile(`^[a-zA-Z0-9._~-]+$`)
	cardSecret     = regexp.MustCompile(`(?i)(?:shu_(?:agent|user)_|sh[cpt]_)[a-z0-9_-]{43}|shl_[a-z0-9+/]{40}` +
		`|\bbearer\s+\S+|\bauthorization\s*:\s*basic\s+\S+|\bbasic\s+[a-z0-9+/]{16,}`)
)

// 只认完整的回环字面量，不调用 DNS，也不接受操作系统对 localhost 的自定义映射。
func localAddress(host string) (string, error) {
	h, port, err := net.SplitHostPort(host)
	if err != nil || net.JoinHostPort(h, port) != host {
		return "", errLocalOrigin
	}
	n, err := strconv.ParseUint(port, 10, 16)
	if err != nil || n == 0 || strconv.FormatUint(n, 10) != port {
		return "", errLocalOrigin
	}
	switch h {
	case "localhost":
		h = "127.0.0.1"
	case "127.0.0.1", "::1":
	default:
		return "", errLocalOrigin
	}
	return net.JoinHostPort(h, port), nil
}

func localEndpoint(raw string, rpc bool) (string, error) {
	u, err := url.Parse(raw)
	// 原串必须精确匹配。拒绝转义、用户信息、查询、片段及路径规范化歧义。
	if err != nil || len(raw) > 2048 || (u.Scheme != "http" && u.Scheme != "https") || raw != u.Scheme+"://"+u.Host+u.Path {
		return "", errLocalOrigin
	}
	if rpc {
		if !strings.HasPrefix(u.Path, "/") || strings.TrimSuffix(u.Path, "/") == localCardPath {
			return "", errLocalRPC
		}
		if u.Path != "/" {
			for _, part := range strings.Split(strings.TrimSuffix(u.Path[1:], "/"), "/") {
				if !localSegment.MatchString(part) || part == "." || part == ".." {
					return "", errLocalRPC
				}
			}
		}
	} else if u.Path != "" && u.Path != "/" {
		return "", errLocalOrigin
	}
	return localAddress(u.Host)
}

// 仅固定回环拨号和端口。调用方必须使用审核过的 CardURL / RPCURL，并按操作设置期限。
func localClient(origin string) (*http.Client, error) {
	pinned, err := localEndpoint(origin, false)
	if err != nil {
		return nil, err
	}
	d := net.Dialer{Timeout: 8 * time.Second}
	return &http.Client{
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
				target, err := localAddress(addr)
				if err != nil || target != pinned {
					return nil, errLocalOrigin
				}
				return d.DialContext(ctx, network, pinned)
			},
			MaxResponseHeaderBytes: 64 << 10,
			IdleConnTimeout:        15 * time.Second,
		},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}, nil
}

func readLocal(ctx context.Context, origin string) (*localService, error) {
	return readLocalWithAuth(ctx, origin, nil)
}

func readLocalWithAuth(ctx context.Context, origin string, auth *localAuth) (*localService, error) {
	client, err := localClient(origin)
	if err != nil {
		return nil, err
	}
	defer client.CloseIdleConnections()
	if auth != nil {
		client.Transport.(*http.Transport).TLSClientConfig = auth.tls
	}
	ctx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	cardURL := strings.TrimSuffix(origin, "/") + localCardPath
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cardURL, nil)
	if err != nil {
		return nil, errLocalOrigin
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("A2A-Version", "1.0")
	secrets, err := auth.inject(req)
	if err != nil {
		return nil, err
	}
	res, err := client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New(i18n.Text("无法读取本地卡片，请确认服务已启动且监听该回环地址", "Could not read the local card. Check that the service is listening on this loopback address."))
	}
	defer res.Body.Close()
	auth.invalidate(res)
	if res.StatusCode == 401 || res.StatusCode == 403 {
		return nil, errLocalAuth
	}
	if res.StatusCode != http.StatusOK {
		return nil, errors.New(i18n.Text("本地卡片未返回 HTTP 200，请检查公开卡片地址和访问权限", "The local card did not return HTTP 200. Check the public card URL and access permissions."))
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, localCardLimit+1))
	if err != nil {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, errors.New(i18n.Text("本地卡片传输中断", "Local card transfer interrupted."))
	}
	return parseLocalWithAuth(origin, data, auth, secrets)
}

func localLabel(s string) bool {
	return s != "" && len(s) <= 512 && strings.TrimSpace(s) == s && strings.IndexFunc(s, func(r rune) bool {
		return !unicode.IsPrint(r) || r == utf8.RuneError
	}) < 0
}

func parseLocal(origin string, data []byte) (*localService, error) {
	return parseLocalWithAuth(origin, data, nil, nil)
}

func parseLocalWithAuth(origin string, data []byte, auth *localAuth, secrets []string) (*localService, error) {
	if len(data) > localCardLimit {
		return nil, errors.New(i18n.Text("本地卡片超过 512 KiB", "The local card exceeds 512 KiB."))
	}
	// 使用大小写精确匹配的 JSON 字段，与 Server 的解析结果一致。完整协议校验由 Server 执行。
	var card map[string]any
	if !utf8.Valid(data) || json.Unmarshal(data, &card) != nil {
		return nil, errors.New(i18n.Text("本地卡片必须是 UTF-8 JSON 对象", "The local card must be a UTF-8 JSON object."))
	}
	if echoes(string(data), secrets) {
		return nil, errLocalAuth
	}
	// 在展示和上传前检查解码后的所有字符串，包括重复键和转义形式。
	dec := json.NewDecoder(bytes.NewReader(data))
	for {
		t, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, errors.New(i18n.Text("无法解码本地卡片", "Could not decode the local card."))
		}
		if s, ok := t.(string); ok && (cardSecret.MatchString(s) || echoes(s, secrets)) {
			return nil, errors.New(i18n.Text("本地卡片疑似含有凭证，请移除后重试", "The local card appears to contain credentials. Remove them and try again."))
		}
	}
	name, _ := card["name"].(string)
	version, _ := card["version"].(string)
	if !localLabel(name) || !localLabel(version) {
		return nil, errors.New(i18n.Text("本地卡片名称或版本不适合在终端显示", "The local card name or version cannot be displayed safely in a terminal."))
	}
	interfaces, _ := card["supportedInterfaces"].([]any)
	if len(interfaces) == 0 {
		return nil, errLocalRPC
	}
	first, _ := interfaces[0].(map[string]any)
	if first["protocolBinding"] != "JSONRPC" || first["protocolVersion"] != "1.0" {
		return nil, errLocalRPC
	}
	rpc, _ := first["url"].(string)
	addr, err := localEndpoint(origin, false)
	if err != nil {
		return nil, err
	}
	target, err := localEndpoint(rpc, true)
	if err != nil || target != addr || strings.HasPrefix(rpc, "https://") != strings.HasPrefix(origin, "https://") {
		return nil, errLocalRPC
	}
	if auth != nil && auth.config.RPCURL != rpc {
		return nil, errScheme
	}
	public, err := auth.publicCard(card, data)
	if err != nil {
		return nil, err
	}
	return &localService{CardURL: strings.TrimSuffix(origin, "/") + localCardPath, RPCURL: rpc, Name: name, Version: version, Card: public, auth: auth}, nil
}
