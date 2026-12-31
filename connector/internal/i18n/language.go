package i18n

import (
	"os"
	"strings"
)

// Connector 进程只选一次语言，服务卡片、空间名和代理报文保留原文。
var english = prefersEnglish(os.Getenv)

func prefersEnglish(getenv func(string) string) bool {
	for _, name := range []string{"SHUNHUA_LANG", "LC_ALL", "LC_MESSAGES", "LANG"} {
		if value := strings.ToLower(strings.TrimSpace(getenv(name))); value != "" {
			if i := strings.IndexAny(value, "_-.@"); i >= 0 {
				value = value[:i]
			}
			return value == "en"
		}
	}
	return false
}

// Text selects the user-facing message for this process.
func Text(zh, en string) string {
	if english {
		return en
	}
	return zh
}
