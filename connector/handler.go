package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const rpcBodyLimit = 8 << 20

// 每个通道只持有一对经确认的本地地址，路径、Host 和端口均不取自隧道请求。
func newTunnelHandler(service *localService, ready func()) (http.Handler, func(), error) {
	cardURL, rpcURL := service.CardURL, service.RPCURL
	origin, ok := strings.CutSuffix(cardURL, localCardPath)
	if !ok || strings.HasSuffix(origin, "/") {
		return nil, nil, errLocalOrigin
	}
	client, err := localClient(origin)
	if err != nil {
		return nil, nil, err
	}
	pinned, _ := localEndpoint(origin, false)
	target, err := localEndpoint(rpcURL, true)
	if err != nil || pinned != target || strings.HasPrefix(origin, "https://") != strings.HasPrefix(rpcURL, "https://") {
		return nil, nil, errLocalRPC
	}
	auth := service.auth
	if auth != nil {
		if rpcURL != auth.config.RPCURL || !strings.HasPrefix(rpcURL, origin+"/") {
			return nil, nil, errLocalRPC
		}
		client.Transport.(*http.Transport).TLSClientConfig = auth.tls
	}
	client.Transport.(*http.Transport).DisableCompression = true
	var active atomic.Bool
	activate := sync.OnceFunc(func() {
		active.Store(true)
		ready()
	})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor != 2 || r.Host != "shunhua" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		var dest string
		switch {
		case r.Method == "POST" && r.RequestURI == "/ready":
			activate()
			w.WriteHeader(http.StatusNoContent)
			return
		case r.Method == "GET" && r.RequestURI == "/card":
			dest = cardURL
		case r.Method == "OPTIONS" && r.RequestURI == "/rpc":
			dest = rpcURL
		case r.Method == "POST" && r.RequestURI == "/rpc" && active.Load():
			dest = rpcURL
		default:
			w.WriteHeader(http.StatusForbidden)
			return
		}

		ctx := r.Context()
		var body io.Reader
		if r.Method == "POST" {
			data, status := tunnelBody(r)
			if status != 0 {
				w.WriteHeader(status)
				return
			}
			body = bytes.NewReader(data)
		} else {
			var cancel context.CancelFunc
			ctx, cancel = context.WithTimeout(ctx, 8*time.Second)
			defer cancel()
		}
		req, err := http.NewRequestWithContext(ctx, r.Method, dest, body)
		if err != nil {
			localFailure(w, "protocol")
			return
		}
		// 不提供可重放的请求体，也不复制 Idempotency-Key、认证、Cookie 或尾部字段。
		req.GetBody = nil
		req.Header.Set("User-Agent", "")
		req.Header.Set("A2A-Version", "1.0")
		req.Header.Set("Accept", "application/json")
		if r.Method == "POST" {
			req.Header.Set("Content-Type", "application/json")
			if r.Header.Get("Accept") == "text/event-stream" {
				req.Header.Set("Accept", "text/event-stream")
			}
			for _, name := range []string{"A2A-Extensions", "Traceparent", "X-Shunhua-Invocation-Link"} {
				if value := r.Header.Get(name); value != "" {
					req.Header.Set(name, value)
				}
			}
		}
		secrets, err := auth.inject(req)
		if err != nil {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		res, err := client.Do(req)
		if err != nil {
			localTransportFailure(w, err)
			return
		}
		defer res.Body.Close()
		auth.invalidate(res)
		if res.StatusCode < 200 || res.StatusCode >= 300 && res.StatusCode < 400 || res.Header.Get("Content-Encoding") != "" {
			localFailure(w, "protocol")
			return
		}
		switch r.Method {
		case "GET":
			serveLocalCard(w, res, origin, rpcURL, auth, secrets)
		case "OPTIONS":
			w.WriteHeader(res.StatusCode)
		default:
			if len(secrets) != 0 {
				relayProtected(w, res, secrets)
				return
			}
			relayRPC(w, res)
		}
	})
	return handler, client.CloseIdleConnections, nil
}

// 先收齐并检查请求，再让本地服务看见业务，防止截断的超限请求触发执行。
func tunnelBody(r *http.Request) ([]byte, int) {
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" ||
		len(r.Header.Values("Content-Type")) != 1 || len(r.Header.Values("Content-Encoding")) != 0 {
		return nil, http.StatusUnsupportedMediaType
	}
	if r.ContentLength > rpcBodyLimit {
		return nil, http.StatusRequestEntityTooLarge
	}
	data, err := io.ReadAll(io.LimitReader(r.Body, rpcBodyLimit+1))
	if len(data) > rpcBodyLimit {
		return nil, http.StatusRequestEntityTooLarge
	}
	if err != nil || !json.Valid(data) {
		return nil, http.StatusBadRequest
	}
	return data, 0
}

func localFailure(w http.ResponseWriter, kind string) {
	w.Header().Set("X-Shunhua-Local-Error", kind)
	if kind == "changed" {
		w.WriteHeader(http.StatusConflict)
	} else {
		w.WriteHeader(http.StatusBadGateway)
	}
}

func localTransportFailure(w http.ResponseWriter, err error) {
	var timeout net.Error
	var op *net.OpError
	switch {
	case errors.As(err, &timeout) && timeout.Timeout():
		localFailure(w, "timeout")
	case errors.As(err, &op), errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		localFailure(w, "connection")
	default:
		localFailure(w, "protocol")
	}
}

func serveLocalCard(w http.ResponseWriter, res *http.Response, origin, rpcURL string, auth *localAuth, secrets []string) {
	if res.StatusCode != http.StatusOK {
		w.WriteHeader(res.StatusCode)
		return
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, localCardLimit+1))
	if err != nil {
		localTransportFailure(w, err)
		return
	}
	// 重新检查凭证和端口；服务端再对照确认时提交的完整卡片。
	current, err := parseLocalWithAuth(origin, data, auth, secrets)
	if err != nil || current.RPCURL != rpcURL {
		localFailure(w, "changed")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Write(current.Card)
}

type streamWriter struct {
	http.ResponseWriter
}

func (w streamWriter) Write(data []byte) (int, error) {
	n, err := w.ResponseWriter.Write(data)
	if err == nil {
		err = http.NewResponseController(w.ResponseWriter).Flush()
	}
	return n, err
}

func relayRPC(w http.ResponseWriter, res *http.Response) {
	// 仅传递协议使用的响应头。缺少 Content-Type 时禁止 net/http 自行猜测。
	w.Header()["Content-Type"] = nil
	for _, name := range []string{"Content-Type", "A2A-Extensions"} {
		if value := res.Header.Get(name); value != "" {
			w.Header().Set(name, value)
		}
	}
	w.WriteHeader(res.StatusCode)
	if _, err := io.Copy(streamWriter{w}, res.Body); err != nil {
		// 已发送的帧不能撤回。让 HTTP/2 复位本次请求，不能追加一个成功的 EOF。
		panic(http.ErrAbortHandler)
	}
}
