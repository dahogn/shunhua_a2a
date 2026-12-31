package i18n

import "testing"

func TestLanguagePreference(t *testing.T) {
	for _, test := range []struct {
		env  map[string]string
		want bool
	}{
		{nil, false},
		{map[string]string{"LANG": "en_US.UTF-8"}, true},
		{map[string]string{"LANG": "zh_CN", "LC_MESSAGES": "en-GB"}, true},
		{map[string]string{"LC_MESSAGES": "en", "LC_ALL": "C"}, false},
		{map[string]string{"LC_ALL": "zh_CN", "SHUNHUA_LANG": "en"}, true},
		{map[string]string{"LANG": "en", "SHUNHUA_LANG": "zh-CN"}, false},
		{map[string]string{"LANG": "english"}, false},
	} {
		if got := prefersEnglish(func(name string) string { return test.env[name] }); got != test.want {
			t.Errorf("locale %v: got English=%v", test.env, got)
		}
	}
}
