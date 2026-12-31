package main

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const (
	proxyHost  = "127.0.0.1:8300"
	proxySpace = "example"
	proxyList  = "/spaces/" + proxySpace + "/agents"
	proxyAgent = "98765432-1234-4544-8921-123456789000"
	proxyRPC   = proxyList + "/" + proxyAgent + "/"
	proxyCard  = proxyList + "/" + proxyAgent + localCardPath
)

func testToken(prefix string) string {
	key := make([]byte, 32)
	rand.Read(key)
	return prefix + base64.RawURLEncoding.EncodeToString(key)
}

func proxyRequestForTest(method, path, token, text string) *http.Request {
	r := httptest.NewRequest(method, path, strings.NewReader(text))
	r.Host = proxyHost
	r.RemoteAddr = "127.0.0.1:63000"
	r.Header.Set("Authorization", "Bearer "+token)
	if method == "POST" {
		r.Header.Set("Content-Type", "application/a2a+json")
		r.Header.Set("A2A-Version", "1.0")
	}
	return r
}

func TestProxyScope(t *testing.T) {
	local := testToken("shp_")
	key := testToken("shu_agent_")
	if !validProxyToken(local) || validProxyToken(key) || validProxyToken("shp_invalid") {
		t.Fatal("invalid credential classes")
	}
	var reads, hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits.Add(1); w.WriteHeader(500) }))
	defer server.Close()
	get := func(context.Context) (string, error) { reads.Add(1); return key, nil }
	handler, clean, err := newProxyHandler(server.URL, proxySpace, proxyHost, local, get)
	if err != nil {
		t.Fatal(err)
	}
	defer clean()
	reject := func(r *http.Request) {
		t.Helper()
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, r)
		if out.Code < 400 || out.Code >= 500 || out.Body.Len() != 0 || hits.Load() != 0 || reads.Load() != 0 {
			t.Fatalf("invalid request passed authorization or routing, status %d", out.Code)
		}
	}
	for _, item := range []struct{ method, path string }{
		{"GET", "http://" + proxyHost + proxyCard}, {"GET", "/api/me"}, {"GET", proxyRPC}, {"GET", proxyList + "?q=t&q=w"},
		{"GET", proxyList + "?q=" + local}, {"GET", proxyCard + "?url=https://example.com"},
		{"GET", proxyList + "/%2e%2e/secret"}, {"GET", "/spaces/other/agents"}, {"GET", proxyList + "/name" + localCardPath},
		{"GET", "/spaces/%65xample/agents"}, {"GET", proxyList + "/../agents"}, {"GET", proxyList + "//" + proxyAgent + localCardPath},
		{"POST", proxyCard}, {"POST", proxyRPC + "?q=other"}, {"POST", proxyRPC + "rest"}, {"POST", proxyRPC + "/"},
		{"POST", proxyRPC + "?A2A-Version=1.0"}, {"DELETE", proxyRPC},
	} {
		reject(proxyRequestForTest(item.method, item.path, local, ""))
	}
	for _, mutate := range []func(*http.Request){
		func(r *http.Request) { r.RemoteAddr = "192.0.2.1:1234" },
		func(r *http.Request) { r.Host = "localhost:8300" },
		func(r *http.Request) { r.Header.Del("Authorization") },
		func(r *http.Request) { r.Header.Set("Authorization", "Bearer "+key) },
		func(r *http.Request) { r.Header.Add("Authorization", "Bearer "+local) },
		func(r *http.Request) { r.Header.Set("Origin", "null") },
		func(r *http.Request) { r.Header.Set("Cookie", "") },
		func(r *http.Request) { r.Header.Set("Proxy-Authorization", "test") },
		func(r *http.Request) { r.Header.Set("Upgrade", "websocket") },
		func(r *http.Request) { r.Header.Add("A2A-Version", "1.0") },
		func(r *http.Request) { r.Header.Set("Traceparent", local) },
		func(r *http.Request) { r.Header.Set("Content-Encoding", "gzip") },
		func(r *http.Request) { r.Trailer = http.Header{"X-Trailer": []string{"test"}} },
		func(r *http.Request) { r.ContentLength = rpcBodyLimit + 1 },
	} {
		r := proxyRequestForTest("POST", proxyRPC, local, "{}")
		mutate(r)
		reject(r)
	}
	for _, data := range []string{"{", "\"\xff\"", "\"" + local + "\"", "\"\\u0073" + local[1:] + "\""} {
		reject(proxyRequestForTest("POST", proxyRPC, local, data))
	}
	for _, proposal := range []struct{ host, origin string }{{"0.0.0.0:8300", server.URL}, {"localhost:8300", server.URL}, {proxyHost, "http://" + proxyHost}, {proxyHost, "http://example.org"}, {proxyHost, server.URL + "/api"}} {
		if _, _, err := newProxyHandler(proposal.origin, proxySpace, proposal.host, local, get); err == nil {
			t.Fatal("accepted invalid origin or bind address")
		}
	}
}

func TestProxyDiscovery(t *testing.T) {
	local, key := testToken("shp_"), testToken("shu_agent_")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+key || r.Header.Get("Traceparent") != "" || r.Header.Get("X-Shunhua-Parent-Link") != "" {
			t.Error("unexpected GET identity or context")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Set-Cookie", "invalid")
		switch r.URL.Path {
		case "/spaces/":
			fmt.Fprintf(w, "[{\"id\":%q}]", proxySpace)
		case proxyList:
			if r.URL.Query().Get("q") != "舜华?" {
				t.Error("wrong discovery filter")
			}
			fmt.Fprintf(w, `[{"id":%q,"gatewayCardUrl":%q,"canInvoke":true}]`, proxyAgent, "http://"+r.Host+proxyCard)
		case proxyCard:
			fmt.Fprintf(w, `{"name":"test","capabilities":{"streaming":true},"supportedInterfaces":[{"protocolBinding":"JSONRPC","protocolVersion":"1.0","url":%q},{"protocolBinding":"GRPC","url":"https://other.example/"}]}`, "http://"+r.Host+proxyRPC)
		default:
			t.Error("unexpected route")
		}
	}))
	defer server.Close()
	handler, clean, err := newProxyHandler(server.URL, proxySpace, proxyHost, local, func(context.Context) (string, error) { return key, nil })
	if err != nil {
		t.Fatal(err)
	}
	defer clean()
	for path, want := range map[string]string{"/spaces/": proxySpace, proxyList + "?q=" + url.QueryEscape("舜华?"): "http://" + proxyHost + proxyCard, proxyCard: "http://" + proxyHost + proxyRPC} {
		r := proxyRequestForTest("GET", path, local, "")
		r.Header.Set("Traceparent", "trace")
		r.Header.Set("X-Shunhua-Parent-Link", "private")
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, r)
		raw := out.Body.String()
		if out.Code != 200 || !json.Valid(out.Body.Bytes()) || !strings.Contains(raw, want) || strings.Contains(raw, server.URL) || strings.Contains(raw, "other.example") || out.Header().Get("Set-Cookie") != "" {
			t.Fatalf("invalid metadata for path %s", path)
		}
	}
	for path, body := range map[string]string{
		"/spaces/": `[{"id":"another"}]`,
		proxyList:  fmt.Sprintf(`[{"id":%q,"gatewayCardUrl":"https://other.example/"}]`, proxyAgent),
		proxyCard:  fmt.Sprintf(`{"supportedInterfaces":[{"protocolBinding":"JSONRPC","protocolVersion":"1.0","url":%q}]}`, server.URL+"/wrong/target"),
	} {
		if _, ok := proxyMetadata(strings.NewReader(body), server.URL, "http://"+proxyHost, proxySpace, proxyList, path); ok {
			t.Fatal("untrusted metadata accepted")
		}
	}
}

func TestProxyCredentialFailure(t *testing.T) {
	local := testToken("shp_")
	var hits atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { hits.Add(1); w.WriteHeader(500) }))
	defer server.Close()
	for _, tc := range []struct {
		err  error
		want int
	}{
		{serverError(401), 403}, {serverError(403), 403}, {serverError(404), 403}, {serverError(409), 403},
		{errors.New("hidden diagnostics"), 502}, {nil, 502},
	} {
		handler, clean, err := newProxyHandler(server.URL, proxySpace, proxyHost, local, func(context.Context) (string, error) { return testToken("shu_user_"), tc.err })
		if err != nil {
			t.Fatal(err)
		}
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, proxyRequestForTest("POST", proxyRPC, local, "{}"))
		clean()
		if out.Code != tc.want || hits.Load() != 0 || out.Body.Len() != 0 {
			t.Fatal("credential rejection failed")
		}
	}
}

func TestProxyForwardsOnce(t *testing.T) {
	local, key, next := testToken("shp_"), testToken("shu_agent_"), testToken("shu_agent_")
	var hits, reads atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count := hits.Add(1)
		want := next
		if count == 1 {
			want = key
		}
		if r.Header.Get("Authorization") != "Bearer "+want || r.URL.Path != proxyRPC || r.Method != "POST" || r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Accept") != "application/json" || r.Header.Get("A2A-Version") != "1.0" || r.Header.Get("A2A-Extensions") != "https://example.org/v1" || r.Header.Get("Traceparent") != "trace" || r.Header.Get("X-Shunhua-Parent-Link") != "parent" {
			t.Error("incorrect route or authorization")
		}
		for _, name := range []string{"X-Forwarded-For", "X-Shunhua-Invocation-Link", "Idempotency-Key", "Cookie", "X-Other"} {
			if r.Header.Get(name) != "" {
				t.Errorf("forbidden header %s", name)
			}
		}
		if body, err := io.ReadAll(r.Body); err != nil || string(body) != "{}" {
			t.Error("wrong payload")
		}
		w.Header().Set("Set-Cookie", "must not pass")
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("A2A-Extensions", "https://example.org/v1")
		switch count {
		case 1:
			io.WriteString(w, "{}")
		case 2:
			w.Header().Set("Location", "https://other.example/")
			w.WriteHeader(307)
		case 3:
			w.WriteHeader(401)
		case 4:
			w.Header().Set("Retry-After", "1")
			w.WriteHeader(429)
		case 5:
			panic(http.ErrAbortHandler)
		}
	}))
	defer server.Close()
	handler, clean, err := newProxyHandler(server.URL, proxySpace, proxyHost, local, func(context.Context) (string, error) {
		if reads.Add(1) == 1 {
			return key, nil
		}
		return next, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	defer clean()
	for i, status := range []int{200, 502, 401, 429, 502} {
		req := proxyRequestForTest("POST", strings.TrimSuffix(proxyRPC, "/"), local, "{}")
		req.Header.Set("Authorization", "bearER   "+local)
		req.Header.Set("Content-Type", "application/json; param="+local)
		req.Header.Set("A2A-Extensions", "https://example.org/v1")
		req.Header.Set("Traceparent", "trace")
		req.Header.Set("X-Shunhua-Parent-Link", "parent")
		req.Header.Set("X-Shunhua-Invocation-Link", "must not pass")
		req.Header.Set("X-Forwarded-For", "192.0.2.1")
		req.Header.Set("X-Other", "must not pass")
		req.Header.Set("Idempotency-Key", "must not pass")
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, req)
		if out.Code != status || int(hits.Load()) != i+1 || int(reads.Load()) != i+1 ||
			out.Header().Get("Set-Cookie") != "" || out.Header().Get("Location") != "" {
			t.Fatalf("request %d status %d, unexpected replay or header", i+1, out.Code)
		}
		if status == 200 && (out.Body.String() != "{}" || out.Header().Get("A2A-Extensions") != "https://example.org/v1") || status == 429 && out.Header().Get("Retry-After") != "1" {
			t.Error("gateway response changed")
		}
	}
}

func TestProxySSE(t *testing.T) {
	local, key := testToken("shp_"), testToken("shu_agent_")
	canceled := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != "text/event-stream" || r.URL.Query().Get("A2A-Version") != "1.0" {
			t.Error("incorrect stream request")
		}
		io.Copy(io.Discard, r.Body)
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "data: {}\n\n")
		w.(http.Flusher).Flush()
		select {
		case <-r.Context().Done():
			close(canceled)
		case <-time.After(8 * time.Second):
		}
	}))
	defer server.Close()
	proxy := httptest.NewUnstartedServer(nil)
	host := proxy.Listener.Addr().String()
	handler, clean, err := newProxyHandler(server.URL, proxySpace, host, local, func(context.Context) (string, error) { return key, nil })
	if err != nil {
		t.Fatal(err)
	}
	defer clean()
	proxy.Config.Handler = handler
	proxy.Start()
	defer proxy.Close()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "POST", proxy.URL+proxyRPC+"?A2A-Version=1.0", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+local)
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Content-Type", "application/json")
	res, err := proxy.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if line, err := bufio.NewReader(res.Body).ReadString('\n'); err != nil || line != "data: {}\n" {
		t.Fatal("first frame was not flushed")
	}
	cancel()
	select {
	case <-canceled:
	case <-time.After(3 * time.Second):
		t.Fatal("client cancellation did not reach gateway")
	}
}

func TestProxyReleasesCapacity(t *testing.T) {
	local := testToken("shp_")
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	started, done := make(chan struct{}, proxyLimit+2), make(chan struct{}, proxyLimit+2)
	handler, cleanup, err := newProxyHandler("https://example.test", proxySpace, proxyHost, local, func(ctx context.Context) (string, error) {
		started <- struct{}{}
		<-ctx.Done()
		return "", ctx.Err()
	})
	if err != nil {
		t.Fatal(err)
	}
	defer cleanup()
	call := func(payload string) int {
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, proxyRequestForTest("POST", proxyRPC, local, payload).WithContext(ctx))
		return out.Code
	}
	for range proxyLimit {
		go func() { call("{}"); done <- struct{}{} }()
	}
	for range proxyLimit {
		select {
		case <-started:
		case <-ctx.Done():
			t.Fatal("proxy capacity not reached")
		}
	}
	if call(`{"method":"SendMessage","METHOD":"GetTask"}`) != 429 {
		t.Fatal("proxy accepted extra business request")
	}
	for _, control := range []string{"GetTask", "CancelTask"} {
		go func() { call(`{"method":"` + control + `"}`); done <- struct{}{} }()
		select {
		case <-started:
		case <-ctx.Done():
			t.Fatal("task control blocked by business capacity")
		}
	}
	if call("{") != 429 {
		t.Fatal("proxy accepted overloaded request")
	}
	cancel()
	for range proxyLimit + 2 {
		<-done
	}
	if call("{") != 400 {
		t.Fatal("proxy failed to release a slot")
	}
}
