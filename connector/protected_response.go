package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"slices"
	"strings"
)

const replyLimit = 16 << 20

func echoes(text string, secrets []string) bool {
	return slices.ContainsFunc(secrets, func(secret string) bool { return strings.Contains(text, secret) })
}

// 检查解码后的键和值，覆盖 JSON 转义、重复键和跨网络分片回显。
func safeReply(data []byte, secrets []string) bool {
	if !json.Valid(data) || echoes(string(data), secrets) {
		return false
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	for {
		token, err := decoder.Token()
		if err != nil {
			return err == io.EOF
		}
		if text, ok := token.(string); ok && echoes(text, secrets) {
			return false
		}
	}
}

func relayProtected(w http.ResponseWriter, res *http.Response, secrets []string) {
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		w.WriteHeader(res.StatusCode)
		return
	}
	typ := res.Header.Get("Content-Type")
	ext := res.Header.Get("A2A-Extensions")
	if echoes(typ, secrets) || echoes(ext, secrets) {
		localFailure(w, "protocol")
		return
	}
	media, _, _ := mime.ParseMediaType(typ)
	if media == "text/event-stream" {
		w.Header().Set("Content-Type", typ)
		if ext != "" {
			w.Header().Set("A2A-Extensions", ext)
		}
		w.WriteHeader(res.StatusCode)
		if !relayProtectedEvents(streamWriter{w}, res.Body, secrets) {
			panic(http.ErrAbortHandler)
		}
		return
	}
	if media != "application/json" && media != "application/a2a+json" {
		w.WriteHeader(res.StatusCode)
		return
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, replyLimit+1))
	if err != nil || len(data) > replyLimit || !safeReply(data, secrets) {
		localFailure(w, "protocol")
		return
	}
	res.Body = io.NopCloser(bytes.NewReader(data))
	relayRPC(w, res)
}

// 收齐一条 SSE 事件再验证并交付，保持逐帧刷新。异常断流由调用方重置 HTTP/2 流。
func relayProtectedEvents(out io.Writer, in io.Reader, secrets []string) bool {
	lines := bufio.NewScanner(in)
	lines.Buffer(nil, replyLimit)
	var event, data bytes.Buffer
	for lines.Scan() {
		line := lines.Bytes()
		if len(line)+1+event.Len() > replyLimit || echoes(string(line), secrets) {
			return false
		}
		event.Write(line)
		event.WriteByte('\n')
		if after, ok := bytes.CutPrefix(line, []byte("data:")); ok {
			data.Write(bytes.TrimPrefix(after, []byte(" ")))
			data.WriteByte('\n')
		}
		if len(line) != 0 {
			continue
		}
		if data.Len() > 0 && !safeReply(data.Bytes(), secrets) {
			return false
		}
		if _, err := event.WriteTo(out); err != nil {
			return false
		}
		data.Reset()
	}
	return lines.Err() == nil && event.Len() == 0
}
