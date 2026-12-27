package main

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

func clean(text string, limit int) (string, bool) {
	if utf8.RuneCountInString(text) > limit {
		return "", false
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", false
	}
	for _, r := range text {
		if r != 10 && unicode.IsControl(r) || r >= 0x202a && r <= 0x202e || r >= 0x2066 && r <= 0x2069 {
			return "", false
		}
	}
	return text, true
}

func (d *state) publish(w command, a string, now int64) (string, string) {
	if w.kind == "publish" {
		text, ok := clean(w.Body, 240)
		_, known := find(w.SKU)
		if !ok || !known && w.SKU != "none" {
			return "", invalid
		}
		id := number("p", d.Version)
		d.Posts = append(d.Posts, post{id, a, text, w.SKU, "none", now, map[string]bool{}, nil})
		d.record(now, w.kind, "post")
		return id, ""
	}
	for i := len(d.Posts) - 1; i >= 0; i-- {
		p := &d.Posts[i]
		if p.ID != w.target {
			continue
		}
		switch w.kind {
		case "comment":
			text, ok := clean(w.Body, 120)
			if !ok {
				return "", invalid
			}
			p.Comments = append(p.Comments, comment{number("c", d.Version), a, text, now})
		case "like":
			if p.Hearts[a] == w.Liked {
				return w.target, ""
			}
			p.Hearts = clone(p.Hearts)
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
		if w.kind == "like" && !w.Liked {
			detail = "unlike"
		}
		d.record(now, w.kind, detail)
		return w.target, ""
	}
	return "", missing
}
func (d *state) social(account string) object {
	posts, comments, works := []object{}, []object{}, []object{}
	score := map[string]int{}
	// Serve a bounded recent timeline. Total replies and the visible tail are
	// separate data, including when the oldest reply falls outside this window.
	for i := len(d.Posts) - 1; i >= 0 && len(posts) < 24; i-- {
		p := d.Posts[i]
		posts = append(posts, object{"postId": p.ID, "author": profiles[p.Account], "avatar": p.Account, "postedAt": p.At, "body": p.Body, "sku": p.SKU, "photo": p.Photo, "mine": p.Account == account, "likes": len(p.Hearts), "liked": p.Hearts[account], "replyCount": len(p.Comments)})
		for _, c := range p.Comments[max(0, len(p.Comments)-4):] {
			comments = append(comments, object{"commentId": c.ID, "postId": p.ID, "author": profiles[c.Account], "body": c.Body, "postedAt": c.At})
		}
		score[p.SKU] += 1 + len(p.Hearts) + len(p.Comments)
	}
	for _, p := range catalogue {
		works = append(works, object{"sku": p.SKU, "title": p.Title, "unitKrw": p.Price, "mentions": score[p.SKU]})
	}
	return object{"revision": d.Social, "posts": posts, "comments": comments, "works": works}
}
