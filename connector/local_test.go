package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func cardBytes(rpc string) []byte {
	b, _ := json.Marshal(map[string]any{
		"name": "核对清单", "version": "1.0.0", "description": "示例",
		"supportedInterfaces": []any{map[string]string{
			"url": rpc, "protocolVersion": "1.0", "protocolBinding": "JSONRPC",
		}},
	})
	return b
}

func TestLocalRead(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != "GET" || r.RequestURI != localCardPath || r.Header.Get("A2A-Version") != "1.0" ||
			r.Header.Get("Authorization") != "" || r.Header.Get("Cookie") != "" {
			t.Error("unexpected local request")
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(cardBytes("http://" + strings.Replace(r.Host, "localhost", "127.0.0.1", 1) + "/agent/rpc"))
	}))
	defer server.Close()
	origin := strings.Replace(server.URL, "127.0.0.1", "localhost", 1)
	service, err := readLocal(t.Context(), origin+"/")
	if err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 || service.CardURL != origin+localCardPath || service.Name != "核对清单" || service.Version != "1.0.0" || service.RPCURL != server.URL+"/agent/rpc" ||
		string(service.Card) != string(cardBytes(service.RPCURL)) {
		t.Fatal("local service does not match approved addresses, identity or card")
	}
}

func TestLocalAddress(t *testing.T) {
	for _, origin := range []string{"http://127.0.0.1:80", "http://[::1]:65535", "http://localhost:1/", "https://localhost:8000"} {
		if _, err := localClient(origin); err != nil {
			t.Errorf("invalid origin %q: %v", origin, err)
		}
	}
	for _, origin := range []string{"https://other:8000", "http://localhost", "http://localhost:00080",
		"http://localhost:0", "http://localhost:65536", "http://127.1:8000", "http://127.0.0.2:8000", "http://[::ffff:127.0.0.1]:8000",
		"http://localhost.:8000", "http://localhost:8000#", "http://u:p@localhost:8000", "http://localhost:8000?",
		"http://localhost:8000/path", "http://localhost:8000//", "http://0.0.0.0:8000", "http://[::1%25lo]:8000",
	} {
		if _, err := localClient(origin); err == nil {
			t.Errorf("accepted origin %q", origin)
		}
	}
	origin := "http://localhost:8000"
	for _, path := range []string{"/", "/rpc", "/api/v1.0/rpc/", "/a-B_~"} {
		if _, err := parseLocal(origin, cardBytes(origin+path)); err != nil {
			t.Errorf("invalid RPC %q: %v", path, err)
		}
	}
	for _, path := range []string{"", localCardPath, localCardPath + "/", "/rpc#", "/rpc?", "//", "/a//b", "/./rpc", "/v/../rpc", "/rpc;admin", "/rpc\\q", "/%2E./rpc", "/rpc%2Fadmin", "/" + strings.Repeat("a", 2048)} {
		if _, err := parseLocal(origin, cardBytes(origin+path)); err == nil {
			t.Error("accepted non-canonical path")
		}
	}
	for _, rpc := range []string{"https://localhost:8000/rpc", "http://localhost:8001/rpc", "http://[::1]:8000/rpc", "http://127.0.0.1:8000@other:8000/rpc", "http://service:8000/rpc"} {
		if _, err := parseLocal(origin, cardBytes(rpc)); err == nil {
			t.Errorf("accepted different origin %q", rpc)
		}
	}
}

func TestLocalCardRejected(t *testing.T) {
	origin := "http://localhost:8000"
	raw := string(cardBytes(origin + "/rpc"))
	if _, err := parseLocal(origin, []byte(strings.Replace(raw, "核对清单", "Basic Agent", 1))); err != nil {
		t.Fatal("ordinary service name rejected")
	}
	for _, bad := range []string{
		"", "null", "{}", raw + "{}", raw + "\xff", strings.Replace(raw, "1.0\"", "0.3\"", 1),
		strings.Replace(raw, "JSONRPC", "HTTP+JSON", 1), strings.Replace(raw, "supportedInterfaces", "SupportedInterfaces", 1),
		strings.Replace(raw, "核对清单", `card\u001b[2J`, 1), strings.Replace(raw, "1.0.0", `1.0.0\u202e`, 1),
		strings.Replace(raw, "示例", "shc_"+strings.Repeat("x", 43), 1),
		strings.Replace(raw, "示例", "Authorization: Basic dTpw", 1),
		strings.Replace(raw, "示例", `shu\u005fagent_`+strings.Repeat("x", 43), 1),
		strings.Replace(raw, "示例", "shu_user_"+strings.Repeat("x", 43), 1),
		strings.Replace(raw, "示例", `Bearer\tsecret-fixture`, 1),
		strings.Replace(raw, "{", `{"description":"Bearer secret-fixture",`, 1),
	} {
		if svc, err := parseLocal(origin, []byte(bad)); err == nil || svc != nil || strings.Contains(err.Error(), "secret-fixture") {
			t.Error("invalid card accepted or local data leaked")
		}
	}
}

func TestLocalHTTPBoundary(t *testing.T) {
	var escaped atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { escaped.Add(1) }))
	defer other.Close()
	for name, handler := range map[string]http.HandlerFunc{
		"redirect": func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, other.URL, http.StatusFound) },
		"error":    func(w http.ResponseWriter, r *http.Request) { http.Error(w, "secret-fixture", http.StatusForbidden) },
		"too big": func(w http.ResponseWriter, r *http.Request) {
			w.Write(cardBytes("http://" + r.Host + "/rpc"))
			io.WriteString(w, strings.Repeat(" ", localCardLimit))
		},
		"cancel": func(w http.ResponseWriter, r *http.Request) { <-r.Context().Done() },
	} {
		t.Run(name, func(t *testing.T) {
			server := httptest.NewServer(handler)
			defer server.Close()
			ctx, cancel := context.WithTimeout(t.Context(), time.Second)
			defer cancel()
			if svc, err := readLocal(ctx, server.URL); err == nil || svc != nil || strings.Contains(err.Error(), "secret-fixture") {
				t.Fatal("unexpected local result or diagnostics")
			} else if name == "cancel" && !errors.Is(err, context.DeadlineExceeded) {
				t.Error("did not preserve context timeout")
			}
			client, err := localClient(server.URL)
			if err != nil {
				t.Fatal(err)
			}
			defer client.CloseIdleConnections()
			if res, err := client.Get(other.URL); err == nil {
				res.Body.Close()
				t.Fatal("dialed another port")
			}
		})
	}
	if escaped.Load() != 0 {
		t.Fatal("left pinned address")
	}
}
