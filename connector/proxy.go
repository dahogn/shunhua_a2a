package main

import (
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"shunhua/internal/i18n"
)

const (
	proxyLimit   = 16
	proxyTimeout = 10 * time.Minute
)

var (
	proxyTokenFormat = regexp.MustCompile("^shp_[A-Za-z0-9_-]{43}$")
	agentTokenFormat = regexp.MustCompile("^shu_agent_[A-Za-z0-9_-]{43}$")
	agentIDFormat    = regexp.MustCompile("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$")
)

func validProxyToken(token string) bool { return proxyTokenFormat.MatchString(token) }

// 代理只接收带独立本机凭证的程序请求。不能从 URL、转发头或 Cookie 指定部署与调用身份。
func proxyAuthorized(r *http.Request, host string, bearer []byte) bool {
	ip, _, err := net.SplitHostPort(r.RemoteAddr)
	scheme, supplied, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	return err == nil && net.ParseIP(ip).IsLoopback() && r.Host == host &&
		len(r.Header.Values("Origin")) == 0 && len(r.Header.Values("Cookie")) == 0 &&
		len(r.Header.Values("Proxy-Authorization")) == 0 && len(r.Header.Values("Upgrade")) == 0 &&
		len(r.Header.Values("Authorization")) == 1 &&
		ok && strings.EqualFold(scheme, "Bearer") &&
		subtle.ConstantTimeCompare([]byte(strings.TrimLeft(supplied, " ")), bearer) == 1
}

// 只转发经过匹配的原始路径。查询参数单独解码、校验、重新编码。
func proxyRoute(r *http.Request, agents string) (string, bool) {
	path, _, _ := strings.Cut(r.RequestURI, "?")
	u := r.URL
	if u.IsAbs() || u.Host != "" || path != u.Path || u.RawPath != "" || u.ForceQuery || len(r.Trailer) != 0 {
		return "", false
	}
	q, err := url.ParseQuery(u.RawQuery)
	if err != nil {
		return "", false
	}
	for k, v := range q {
		if len(v) != 1 || !utf8.ValidString(v[0]) || strings.ContainsRune(v[0], 0) || cardSecret.MatchString(v[0]) {
			return "", false
		}
		switch {
		case r.Method == "GET" && path == agents && k == "q":
		case r.Method == "POST" && (k == "A2A-Version" || k == "A2A-Extensions") && len(r.Header.Values(k)) == 0:
		default:
			return "", false
		}
	}
	if r.Method == "GET" && (r.ContentLength != 0 || len(r.TransferEncoding) != 0) {
		return "", false
	}
	if path == "/spaces/" || path == agents {
		if r.Method != "GET" {
			return "", false
		}
	} else {
		rest, ok := strings.CutPrefix(path, agents+"/")
		id, suffix, _ := strings.Cut(rest, "/")
		if !ok || !agentIDFormat.MatchString(id) {
			return "", false
		}
		switch {
		case r.Method == "GET" && "/"+suffix == localCardPath:
		case r.Method == "POST" && suffix == "":
			path = agents + "/" + id + "/"
		default:
			return "", false
		}
	}
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	return path, true
}

// JSON 转义不能将本机凭证带出回环边界。普通正文只需检查字节串。
func hasProxyToken(data []byte, token string) bool {
	if bytes.Contains(data, []byte(token)) {
		return true
	}
	if !bytes.Contains(data, []byte("\\u00")) {
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	for {
		value, err := decoder.Token()
		if err != nil {
			return err != io.EOF
		}
		if s, ok := value.(string); ok && strings.Contains(s, token) {
			return true
		}
	}
}

func proxyRequest(ctx context.Context, r *http.Request, destination, localToken string, reserved bool) (*http.Request, int) {
	var body io.Reader
	if r.Method == "POST" {
		// 官方 SDK 同时使用 application/a2a+json 和 application/json。
		media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if err == nil && media == "application/a2a+json" && len(r.Header.Values("Content-Type")) == 1 {
			r.Header.Set("Content-Type", "application/json")
		}
		data, status := tunnelBody(r)
		if reserved {
			var control map[string]json.RawMessage
			var method string
			if status != 0 || json.Unmarshal(data, &control) != nil || json.Unmarshal(control["method"], &method) != nil || (method != "GetTask" && method != "CancelTask") {
				return nil, http.StatusTooManyRequests
			}
		}
		if status != 0 {
			return nil, status
		}
		if !utf8.Valid(data) || hasProxyToken(data, localToken) {
			return nil, http.StatusBadRequest
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, r.Method, destination, body)
	if err != nil {
		return nil, http.StatusBadRequest
	}
	req.Header.Set("User-Agent", "")
	req.Header.Set("Accept", "application/json")
	if r.Method == "POST" {
		req.Header.Set("Content-Type", "application/json")
		for _, name := range []string{"Accept", "A2A-Version", "A2A-Extensions", "Traceparent", "X-Shunhua-Parent-Link"} {
			value := r.Header.Get(name)
			if len(r.Header.Values(name)) > 1 || strings.Contains(value, localToken) {
				return nil, http.StatusBadRequest
			}
			if value != "" {
				req.Header.Set(name, value)
			}
		}
	}
	return req, 0
}

func newProxyHandler(server, spaceID, host, localToken string, credential func(context.Context) (string, error)) (http.Handler, func(), error) {
	origin, err := serverOrigin(server)
	addr, addrErr := localAddress(host)
	if err != nil || server != origin || addrErr != nil || addr != host || !strings.HasPrefix(host, "127.0.0.1:") ||
		!validID.MatchString(spaceID) || !validProxyToken(localToken) || credential == nil || server == "http://"+host {
		return nil, nil, errors.New(i18n.Text("请检查本地代理、部署和空间设置", "Check the local proxy, deployment and space settings."))
	}
	bearer := []byte(localToken)
	// 先占位再读取请求正文，限制网关开始限流前的缓冲内存。
	slots := make(chan struct{}, proxyLimit)
	controls := make(chan struct{}, 2)
	agents := "/spaces/" + spaceID + "/agents"
	client, err := management()
	if err != nil {
		return nil, nil, err
	}
	transport := client.Transport.(*http.Transport).Clone()
	transport.DisableCompression = true
	transport.MaxResponseHeaderBytes = 64 << 10
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		if !proxyAuthorized(r, host, bearer) {
			w.Header().Set("WWW-Authenticate", "Bearer")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		path, ok := proxyRoute(r, agents)
		if !ok {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		// 长流占满业务并发时，仍给目录、卡片、任务查询和取消保留两个位置。
		reserved := false
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			select {
			case controls <- struct{}{}:
				reserved = true
				defer func() { <-controls }()
			default:
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
		}
		timeout := proxyTimeout
		if r.Method == "GET" {
			timeout = 16 * time.Second
		}
		ctx, cancel := context.WithTimeout(r.Context(), timeout)
		defer cancel()
		req, status := proxyRequest(ctx, r, server+path, localToken, reserved)
		if status != 0 {
			w.WriteHeader(status)
			return
		}
		// 每次出站前获取一次当前凭证。禁止重定向、可重放请求体、Idempotency-Key 与失败后补发。
		key, err := credential(ctx)
		if err != nil || !agentTokenFormat.MatchString(key) {
			var code serverError
			if errors.As(err, &code) && (code == 401 || code == 403 || code == 404 || code == 409) {
				w.WriteHeader(http.StatusForbidden)
			} else {
				w.WriteHeader(http.StatusBadGateway)
			}
			return
		}
		req.Header.Set("Authorization", "Bearer "+key)
		req.GetBody = nil
		res, err := transport.RoundTrip(req)
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		defer res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode >= 300 && res.StatusCode < 400 || len(res.Header.Values("Content-Encoding")) != 0 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		media, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
		if media != "application/json" && media != "application/a2a+json" && !(r.Method == "POST" && media == "text/event-stream") {
			if res.StatusCode >= 400 {
				w.WriteHeader(res.StatusCode)
			} else {
				w.WriteHeader(http.StatusBadGateway)
			}
			return
		}
		if r.Method == "POST" {
			if retry := res.Header.Get("Retry-After"); retry != "" && strings.Trim(retry, "0123456789") == "" {
				w.Header().Set("Retry-After", retry)
			}
			relayRPC(w, res)
			return
		}
		if res.StatusCode != http.StatusOK {
			w.WriteHeader(res.StatusCode)
			return
		}
		meta, ok := proxyMetadata(res.Body, server, "http://"+host, spaceID, agents, r.URL.Path)
		if !ok {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(meta)
	})
	return handler, transport.CloseIdleConnections, nil
}

// SDK 会跟随目录和卡片声明的地址。逐项核对网关路径，仅公布代理能处理的接口。
func proxyMetadata(src io.Reader, server, proxy, spaceID, agents, path string) ([]byte, bool) {
	const maxBytes = 16 << 20
	data, err := io.ReadAll(io.LimitReader(src, maxBytes+1))
	if err != nil || len(data) > maxBytes || !utf8.Valid(data) || !json.Valid(data) {
		return nil, false
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var value any
	if decoder.Decode(&value) != nil {
		return nil, false
	}
	if path == "/spaces/" || path == agents {
		rows, ok := value.([]any)
		if !ok {
			return nil, false
		}
		for _, item := range rows {
			row, _ := item.(map[string]any)
			id, _ := row["id"].(string)
			if path == "/spaces/" {
				if id != spaceID {
					return nil, false
				}
				continue
			}
			cardPath := agents + "/" + id + localCardPath
			if !agentIDFormat.MatchString(id) || row["gatewayCardUrl"] != server+cardPath {
				return nil, false
			}
			row["gatewayCardUrl"] = proxy + cardPath
		}
	} else {
		card, _ := value.(map[string]any)
		routes, _ := card["supportedInterfaces"].([]any)
		rpc := strings.TrimSuffix(path, localCardPath) + "/"
		if len(routes) == 0 {
			return nil, false
		}
		endpoint, _ := routes[0].(map[string]any)
		if endpoint["protocolVersion"] != "1.0" || endpoint["protocolBinding"] != "JSONRPC" || endpoint["url"] != server+rpc {
			return nil, false
		}
		card["supportedInterfaces"] = []map[string]string{{"protocolVersion": "1.0", "protocolBinding": "JSONRPC", "url": proxy + rpc}}
		delete(card, "url")
		delete(card, "preferredTransport")
		delete(card, "additionalInterfaces")
	}
	result, err := json.Marshal(value)
	return result, err == nil
}
