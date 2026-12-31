package main

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"shunhua/internal/i18n"
)

var errScheme = errors.New(i18n.Text("本机认证配置无法满足卡片或技能要求，请核对 --auth、作用域和接口地址", "The local authentication configuration does not meet the card or skill requirements. Check --auth, scopes and the service URL."))

func (a *localAuth) supports(scheme any, scopes []any) bool {
	if a == nil {
		return false
	}
	s, ok := scheme.(map[string]any)
	if !ok || len(s) != 1 {
		return false
	}
	cfg := a.config
	if oauth, ok := s["oauth2SecurityScheme"].(map[string]any); ok {
		flows, _ := oauth["flows"].(map[string]any)
		client, _ := flows["clientCredentials"].(map[string]any)
		if cfg.OAuth2 == nil || client["tokenUrl"] != cfg.OAuth2.TokenURL {
			return false
		}
		for _, scope := range scopes {
			name, ok := scope.(string)
			if !ok || !slices.Contains(cfg.OAuth2.Scopes, name) {
				return false
			}
		}
		return true
	}
	if len(scopes) != 0 {
		return false
	}
	if h, ok := s["httpAuthSecurityScheme"].(map[string]any); ok {
		method, _ := h["scheme"].(string)
		return strings.EqualFold(method, "bearer") && (cfg.BearerEnv != "" || cfg.OAuth2 != nil) ||
			strings.EqualFold(method, "basic") && cfg.Basic != nil
	}
	if key, ok := s["apiKeySecurityScheme"].(map[string]any); ok {
		name, _ := key["name"].(string)
		return cfg.APIKey != nil && key["location"] == "header" && strings.EqualFold(name, cfg.APIKey.Header)
	}
	_, mtls := s["mtlsSecurityScheme"].(map[string]any)
	return mtls && cfg.CertFile != ""
}

func (a *localAuth) allows(option any, schemes map[string]any) bool {
	record, ok := option.(map[string]any)
	if !ok || len(record) > 1 {
		return false
	}
	if len(record) == 0 {
		return true
	}
	required, ok := record["schemes"].(map[string]any)
	if !ok {
		return false
	}
	used := make(map[string]bool)
	for id, value := range required {
		scopes, ok := value.(map[string]any)
		if !ok {
			return false
		}
		list, valid := scopes["list"].([]any)
		if len(scopes) != 0 && (!valid || len(scopes) != 1) {
			return false
		}
		scheme, _ := schemes[id].(map[string]any)
		if !a.supports(scheme, list) {
			return false
		}
		// 每种认证只能占一个位置。OAuth 和 HTTP 认证共用 Authorization。
		slot := "authorization"
		if scheme["apiKeySecurityScheme"] != nil {
			slot = "apiKey"
		}
		if scheme["mtlsSecurityScheme"] != nil {
			slot = "mtls"
		}
		if used[slot] {
			return false
		}
		used[slot] = true
	}
	return true
}

func (a *localAuth) allowsAll(card map[string]any) bool {
	schemes, _ := card["securitySchemes"].(map[string]any)
	allows := func(node map[string]any) bool {
		if _, legacy := node["security"]; legacy {
			return false
		}
		raw, present := node["securityRequirements"]
		if !present {
			return true
		}
		options, ok := raw.([]any)
		return ok && (len(options) == 0 || slices.ContainsFunc(options, func(opt any) bool { return a.allows(opt, schemes) }))
	}
	if !allows(card) {
		return false
	}
	skills, _ := card["skills"].([]any)
	for _, skill := range skills {
		entry, _ := skill.(map[string]any)
		if !allows(entry) {
			return false
		}
	}
	return true
}

// 平台只与已认证的隧道通信。本机密钥、授权端点与涉及原始卡片的签名留在工作站。
func (a *localAuth) publicCard(card map[string]any, original []byte) ([]byte, error) {
	if !a.allowsAll(card) {
		return nil, errScheme
	}
	if a == nil {
		return original, nil
	}
	delete(card, "securitySchemes")
	delete(card, "securityRequirements")
	delete(card, "signatures")
	capabilities, _ := card["capabilities"].(map[string]any)
	delete(capabilities, "extendedAgentCard")
	skills, _ := card["skills"].([]any)
	for _, skill := range skills {
		entry, _ := skill.(map[string]any)
		delete(entry, "securityRequirements")
	}
	return json.Marshal(card)
}
