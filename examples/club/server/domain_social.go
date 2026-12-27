package main

import (
	"maps"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

type comment struct {
	ID, Account, Body string
	At                int64
}

type post struct {
	ID, Account, Body, SKU, Photo string
	At                            int64
	Hearts                        map[string]bool
	Comments                      []comment
}

func (s *clubState) validSocial() bool {
	if s.Social < 1 || s.Social > s.Version || s.Posts == nil {
		return false
	}
	seen := map[string]bool{}
	valid := func(id, actor, body string, at int64, limit int) bool {
		text, ok := clean(body, limit)
		if !ok || text != body || profiles[actor] == "" || !domainID.MatchString(id) || seen[id] || at < 1 || at > s.UpdatedAt {
			return false
		}
		seen[id] = true
		return true
	}
	for _, p := range s.Posts {
		_, known := find(p.SKU)
		if !valid(p.ID, p.Account, p.Body, p.At, 240) || !known && p.SKU != "none" || !domainID.MatchString(p.Photo) || p.Hearts == nil || len(p.Comments) > 1_000_000 {
			return false
		}
		for name, liked := range p.Hearts {
			if profiles[name] == "" || !liked {
				return false
			}
		}
		for _, c := range p.Comments {
			if c.At < p.At || !valid(c.ID, c.Account, c.Body, c.At, 120) {
				return false
			}
		}
	}
	return true
}

func clean(text string, limit int) (string, bool) {
	if utf8.RuneCountInString(text) > limit {
		return "", false
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", false
	}
	for _, r := range text {
		if r == utf8.RuneError || r != 10 && unicode.IsControl(r) || r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 {
			return "", false
		}
	}
	return text, true
}

func (d *clubState) publish(a, kind string, w clubInput, now int64) (string, string) {
	if kind == "publish" {
		_, known := find(w.SKU)
		if !known && w.SKU != "none" {
			return "", invalid
		}
		id := number("p", d.Version)
		d.Posts = append(d.Posts, post{id, a, w.Body, w.SKU, "none", now, map[string]bool{}, nil})
		d.record(now, kind, "post")
		return id, ""
	}
	for i := len(d.Posts) - 1; i >= max(0, len(d.Posts)-24); i-- {
		p := &d.Posts[i]
		if p.ID != w.PostID {
			continue
		}
		switch kind {
		case "comment":
			if len(p.Comments) >= 1_000_000 {
				return "", conflict
			}
			p.Comments = append(slices.Clone(p.Comments), comment{number("c", d.Version), a, w.Body, now})
		case "like":
			if p.Hearts[a] == w.Liked {
				return w.PostID, ""
			}
			p.Hearts = maps.Clone(p.Hearts)
			if w.Liked {
				p.Hearts[a] = true
			} else {
				delete(p.Hearts, a)
			}
		case "delete":
			if p.Account != a {
				return "", missing
			}
			d.Posts = append(d.Posts[:i], d.Posts[i+1:]...)
		default:
			return "", invalid
		}
		// Analytics describes activity without retaining personal content.
		detail := "post"
		if kind == "like" && !w.Liked {
			detail = "unlike"
		}
		d.record(now, kind, detail)
		return w.PostID, ""
	}
	return "", missing
}

func (d *clubState) social(account string) domainRow {
	posts, comments, works := []domainRow{}, []domainRow{}, []domainRow{}
	score := map[string]int{}
	// Serve a bounded recent timeline. Total replies and the visible tail are
	// separate data, including when the oldest reply falls outside this window.
	for i := len(d.Posts) - 1; i >= 0 && len(posts) < 24; i-- {
		p := d.Posts[i]
		posts = append(posts, domainRow{
			"postId": p.ID, "author": profiles[p.Account], "avatar": p.Account,
			"postedAt": p.At, "body": p.Body, "sku": p.SKU, "photo": p.Photo,
			"mine": p.Account == account, "likes": len(p.Hearts),
			"liked": p.Hearts[account], "replyCount": len(p.Comments),
		})
		for _, c := range p.Comments[max(0, len(p.Comments)-4):] {
			comments = append(comments, domainRow{"commentId": c.ID, "postId": p.ID, "author": profiles[c.Account], "body": c.Body, "postedAt": c.At})
		}
		score[p.SKU] = min(1_000_000, score[p.SKU]+1+len(p.Hearts)+len(p.Comments))
	}
	for _, p := range catalogue {
		works = append(works, domainRow{"sku": p.SKU, "title": p.Title, "unitKrw": p.Price, "mentions": score[p.SKU]})
	}
	return domainRow{"revision": d.Social, "posts": posts, "comments": comments, "works": works}
}
