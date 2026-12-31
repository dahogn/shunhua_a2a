package main

import (
	"bytes"
	"errors"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLocalAuthorizationPolicy(t *testing.T) {
	const origin = "http://127.0.0.1:8000"
	const secret = "opaque-token"
	t.Setenv("LOCAL_BEARER", secret)
	t.Setenv("LOCAL_WRONG", "shu_agent_"+strings.Repeat("a", 43))
	auth := configured(t, origin, map[string]any{"bearerEnv": "LOCAL_BEARER"})
	for _, item := range []struct {
		method, url, want string
		denied            bool
	}{
		{"GET", origin + localCardPath, "", false},
		{"OPTIONS", origin + tunnelRPC, "", false},
		{"POST", origin + tunnelRPC, "Bearer " + secret, false},
		{"POST", origin + "/other", "", true},
		{"POST", "http://localhost:8000" + tunnelRPC, "", true},
	} {
		r := httptest.NewRequest(item.method, item.url, nil)
		_, err := auth.inject(r)
		if (err != nil) != item.denied || r.Header.Get("Authorization") != item.want {
			t.Fatal("unexpected credential destination")
		}
	}
	raw := string(cardBytes(origin + tunnelRPC))
	card := strings.Replace(raw, "{", `{"securitySchemes":{"agent":{"httpAuthSecurityScheme":{"scheme":"bearer"}}},"securityRequirements":[{"schemes":{"agent":{}}}],`, 1)
	if _, err := parseLocal(origin, []byte(card)); !errors.Is(err, errScheme) {
		t.Fatal("missing credentials accepted")
	}
	if _, err := parseLocalWithAuth(origin, []byte(card), auth, auth.secrets); err != nil {
		t.Fatal(err)
	}
	for _, input := range []string{
		strings.Replace(card, "示例", `opaque-\u0074oken`, 1),
		strings.Replace(card, tunnelRPC, "/other", 1),
		strings.Replace(card, `"bearer"`, `"basic"`, 1),
		strings.Replace(card, `"agent":{}`, `"agent":{},"extra":{}`, 1),
		strings.NewReplacer(`"agent":{}`, `"agent":{},"other":{}`, `"securitySchemes":{`, `"securitySchemes":{"other":{"httpAuthSecurityScheme":{"scheme":"bearer"}},`).Replace(card),
		strings.Replace(card, "{", `{"skills":[{"securityRequirements":[{"schemes":{"extra":{}}}]}],`, 1),
	} {
		if _, err := parseLocalWithAuth(origin, []byte(input), auth, auth.secrets); err == nil || strings.Contains(err.Error(), secret) {
			t.Fatal("untrusted card accepted or leaked data")
		}
	}
	for _, cfg := range []map[string]any{
		{"bearerEnv": "LOCAL_WRONG"},
		{"bearerEnv": "LOCAL_BEARER", "basic": map[string]string{"username": "u", "passwordEnv": "LOCAL_BEARER"}},
		{"bearerEnv": "MISSING_ENV"},
		{"bearer": "inline"},
		{"oauth2": map[string]string{"tokenUrl": "http://id.example/token", "clientId": "x", "secretEnv": "LOCAL_BEARER"}},
		{"keyFile": "key.pem", "certFile": "cert.pem"},
	} {
		cfg["rpcUrl"] = origin + tunnelRPC
		if _, err := loadLocalAuth(origin, authPath(t, cfg)); err == nil {
			t.Fatal("invalid auth config accepted")
		}
	}
	for _, name := range []string{"Authorization", "Content-Type", "Connection", "Forwarded", "Cookie", "X-Shunhua-Invocation-Link", "A2A-Extensions", "X-Key\n", "Host", "Traceparent", "Proxy-Authorization", "X-HTTP-Method-Override", "X-Real-IP"} {
		if apiHeader(name) {
			t.Fatal("accepted reserved or invalid API key header")
		}
	}
}

func TestProtectedStream(t *testing.T) {
	secrets := []string{"stream-secret"}
	const first = "data: {\"result\":\"ok\"}\n\n"
	for _, tail := range []string{
		"data: {\"result\":\"stream-secret\"}\n\n",
		"data: {\ndata: \"result\":\"stream-\\u0073ecret\"}\n\n",
		": stream-secret\n\n",
		"data: {\"result\":",
	} {
		var out bytes.Buffer
		if relayProtectedEvents(&out, strings.NewReader(first+tail), secrets) || out.String() != first {
			t.Fatal("stream leaked content, dropped a safe event or completed after truncation")
		}
	}
}
