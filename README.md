# sorinplaton.github.io

Source of <https://sorinplaton.github.io>, a blog on VMware Cloud Foundation, NSX and Kubernetes.

Built with Hugo and the [PaperMod](https://github.com/adityatelange/hugo-PaperMod) theme. A push to `main` builds the site and deploys it to GitHub Pages.

## Preview

```bash
hugo server
```

## Layout

| Path | Content |
|---|---|
| `content/posts/<slug>/` | One folder per post, `index.md` in English and `index.fr.md` in French |
| `static/images/<slug>/` | Figures and screenshots of a post |
| `data/home.yaml` | One entry per post for the home page |
| `layouts/`, `assets/css/extended/` | Home page and styles on top of PaperMod |

The home page scroll code is third-party, under the MIT license (`static/hp/LICENSE.txt`).
