package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const tunnelRPC = "/approved/a2a"

func tunnelForTest(t *testing.T, origin string, ready func()) http.Handler {
	t.Helper()
	service := &localService{CardURL: origin + localCardPath, RPCURL: origin + tunnelRPC}
	handler, clean, err := newTunnelHandler(service, ready)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(clean)
	return handler
}

func tunnelRequest(method, path string) *http.Request {
	r := httptest.NewRequest(method, path, strings.NewReader("{}"))
	r.ProtoMajor, r.Host = 2, "shunhua"
	r.Header.Set("Content-Type", "application/json")
	return r
}

func tunnelResult(handler http.Handler, req *http.Request) *httptest.ResponseRecorder {
	out := httptest.NewRecorder()
	handler.ServeHTTP(out, req)
	return out
}

func TestTunnelScope(t *testing.T) {
	var ready, hits atomic.Int32
	agent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		data, err := io.ReadAll(r.Body)
		if err != nil || r.Header.Get("A2A-Version") != "1.0" {
			t.Error("invalid local request")
		}
		for _, name := range []string{"Authorization", "Proxy-Authorization", "Cookie", "X-Forwarded-For", "Idempotency-Key", "X-Extra", "X-Api-Key"} {
			if r.Header.Get(name) != "" {
				t.Errorf("received disallowed header %s", name)
			}
		}
		if r.Method != "POST" && (len(data) > 0 || r.Header.Get("Traceparent") != "" || r.Header.Get("X-Shunhua-Invocation-Link") != "") {
			t.Error("business context reached probe")
		}
		switch r.Method + " " + r.RequestURI {
		case "GET " + localCardPath:
			fmt.Fprintf(w, `{"name":"Example","version":"1","supportedInterfaces":[{"protocolBinding":"JSONRPC","protocolVersion":"1.0","url":"http://%s%s"}]}`, r.Host, tunnelRPC)
		case "OPTIONS " + tunnelRPC:
			w.WriteHeader(204)
		case "POST " + tunnelRPC:
			if string(data) != "{}" || r.Header.Get("Traceparent") != "trace" || r.Header.Get("X-Shunhua-Invocation-Link") != "link" || r.Header.Get("A2A-Extensions") != "https://example.test/v1" || r.Header.Get("Accept") != "application/json" {
				t.Error("missing approved body or headers")
			}
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("A2A-Extensions", "https://example.test/v1")
			w.Header().Set("X-Shunhua-Local-Error", "forged")
			w.Header().Set("Set-Cookie", "private")
			w.Header().Set("Trailer", "X-Extra")
			io.WriteString(w, "{}")
			w.Header().Set("X-Extra", "private")
		default:
			t.Error("reached unapproved address")
		}
	}))
	defer agent.Close()
	handler := tunnelForTest(t, agent.URL, func() { ready.Add(1) })
	reject := func(req *http.Request) {
		t.Helper()
		if got := tunnelResult(handler, req).Code; got < 400 || got >= 500 {
			t.Errorf("unexpected rejection status %d", got)
		}
	}
	reject(tunnelRequest("POST", "/rpc"))
	wrong := tunnelRequest("POST", "/ready")
	wrong.Host = "other"
	reject(wrong)
	wrong = tunnelRequest("POST", "/ready")
	wrong.ProtoMajor = 1
	reject(wrong)
	if ready.Load() != 0 || hits.Load() != 0 {
		t.Fatal("activated prematurely")
	}

	for _, item := range []struct {
		method, path string
		status       int
	}{
		{"GET", "/card", 200}, {"OPTIONS", "/rpc", 204}, {"POST", "/ready", 204}, {"POST", "/ready", 204}, {"POST", "/rpc", 200},
	} {
		req := tunnelRequest(item.method, item.path)
		for _, key := range []string{"Authorization", "Proxy-Authorization", "Cookie", "X-Forwarded-For", "Idempotency-Key", "X-Extra", "X-Api-Key"} {
			req.Header.Set(key, "private")
		}
		req.Header.Set("X-Shunhua-Invocation-Link", "link")
		req.Header.Set("Traceparent", "trace")
		req.Header.Set("A2A-Extensions", "https://example.test/v1")
		got := tunnelResult(handler, req)
		if got.Code != item.status {
			t.Fatalf("%s %s returned %d", item.method, item.path, got.Code)
		}
		if item.method == "POST" && item.path == "/rpc" && (len(got.Header()) != 2 || got.Header().Get("Content-Type") != "application/json" || got.Header().Get("A2A-Extensions") != "https://example.test/v1" || got.Body.String() != "{}") {
			t.Error("incorrect response projection")
		}
	}
	for _, path := range []string{"/rpc?dest=other", "/rpc/", "/rpc#fragment", "/%72pc", "/other/../rpc", "//rpc", "/card", "/ready/"} {
		req := tunnelRequest("POST", "/rpc")
		req.RequestURI = path
		reject(req)
	}
	for _, method := range []string{"GET", "CONNECT", "PUT", "DELETE", "PATCH", "HEAD"} {
		reject(tunnelRequest(method, "/rpc"))
	}
	bad := tunnelRequest("POST", "/rpc")
	bad.Header.Set("Content-Type", "text/plain")
	reject(bad)
	huge := tunnelRequest("POST", "/rpc")
	huge.ContentLength = rpcBodyLimit + 1
	reject(huge)
	huge.ContentLength = -1
	huge.Body = io.NopCloser(strings.NewReader(strings.Repeat(" ", rpcBodyLimit) + "{}"))
	reject(huge)
	if ready.Load() != 1 || hits.Load() != 3 {
		t.Error("unexpected activation or traffic")
	}
}

func TestTunnelRefusesRedirectAndCardChange(t *testing.T) {
	var escaped atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { escaped.Add(1) }))
	defer other.Close()
	agent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" {
			json.NewEncoder(w).Encode(map[string]any{
				"name": "Example", "version": "1",
				"supportedInterfaces": []map[string]string{{"url": other.URL + "/other", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}},
			})
			return
		}
		http.Redirect(w, r, other.URL, http.StatusTemporaryRedirect)
	}))
	defer agent.Close()
	if _, _, err := newTunnelHandler(&localService{CardURL: agent.URL + localCardPath, RPCURL: other.URL + "/rpc"}, func() {}); err == nil {
		t.Fatal("allowed another port")
	}
	handler := tunnelForTest(t, agent.URL, func() {})
	check := func(method, path string, status int, kind string) {
		t.Helper()
		got := tunnelResult(handler, tunnelRequest(method, path))
		if got.Code != status || got.Header().Get("X-Shunhua-Local-Error") != kind || got.Header().Get("Location") != "" || got.Body.Len() > 0 {
			t.Errorf("unexpected result %d, expected %d (%s)", got.Code, status, kind)
		}
	}
	check("GET", "/card", 409, "changed")
	check("POST", "/ready", 204, "")
	check("POST", "/rpc", 502, "protocol")
	if escaped.Load() != 0 {
		t.Fatal("redirect followed")
	}
	agent.Close()
	check("POST", "/rpc", 502, "connection")
}

func TestTunnelHTTP2(t *testing.T) {
	var calls atomic.Int32
	release := make(chan struct{})
	canceled := make(chan struct{})
	const first = "data: first\n\n"
	const second = "data: second\n\n"
	agent := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != "text/event-stream" {
			t.Error("missing SSE negotiation")
		}
		if _, err := io.Copy(io.Discard, r.Body); err != nil {
			t.Error(err)
			return
		}
		n := calls.Add(1)
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, first)
		w.(http.Flusher).Flush()
		if n == 3 {
			<-r.Context().Done()
			close(canceled)
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-release:
			if n == 2 {
				panic(http.ErrAbortHandler)
			}
			io.WriteString(w, second)
		}
	}))
	defer agent.Close()
	handler := tunnelForTest(t, agent.URL, func() {})
	server := httptest.NewUnstartedServer(handler)
	server.EnableHTTP2 = true
	server.StartTLS()
	defer server.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	post := func(path string) *http.Response {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, "POST", server.URL+path, strings.NewReader("{}"))
		if err != nil {
			t.Fatal(err)
		}
		req.Host = "shunhua"
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "text/event-stream")
		res, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if res.ProtoMajor != 2 {
			t.Fatal("test requires HTTP/2")
		}
		return res
	}
	ack := post("/ready")
	ack.Body.Close()
	if ack.StatusCode != 204 {
		t.Fatal("not ready")
	}
	for i := 1; i <= 3; i++ {
		res := post("/rpc")
		buf := make([]byte, len(first))
		if _, err := io.ReadFull(res.Body, buf); err != nil || string(buf) != first {
			t.Fatalf("first event %d not delivered: %v", i, err)
		}
		if i <= 2 {
			// 两次都等首帧完全交付，再继续或触发断流。
			select {
			case release <- struct{}{}:
			case <-ctx.Done():
				t.Fatal("delivery stalled")
			}
			tail, err := io.ReadAll(res.Body)
			if i == 1 && (err != nil || string(tail) != second) {
				t.Fatal("lost second event")
			}
			if i == 2 && (err == nil || ctx.Err() != nil) {
				t.Fatal("upstream truncation did not reset HTTP/2 stream")
			}
		}
		res.Body.Close()
	}
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("HTTP/2 cancellation not propagated to agent")
	}
	if calls.Load() != 3 {
		t.Error("business request replayed")
	}
}
