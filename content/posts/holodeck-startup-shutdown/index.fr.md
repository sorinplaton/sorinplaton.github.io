---
title: "Arrêter et démarrer un lab Holodeck VCF 9.1 dans l'ordre officiel, depuis une configuration vide"
date: 2026-12-02
description: "Un cycle complet de holodeck-startup-shutdown sur un lab Holodeck VCF 9.1, depuis une configuration vide : configuration et découverte, vérification de chaque appliance, de chaque runtime VCF et de chaque cluster VKS, arrêt et démarrage dans l'ordre et avec les méthodes de la documentation VCF 9.1, et la page web locale qui suit l'exécution."
summary: "Un outil non officiel arrête et démarre un lab Holodeck VCF 9.1 dans l'ordre que donne la documentation VCF 9.1, avec la méthode documentée pour chaque composant. Cet article suit un cycle complet depuis une configuration vide : configuration, découverte, vérification, arrêt et démarrage, avec chaque écran affiché."
tags: ["VCF 9.1", "Holodeck", "vSAN", "vSphere Supervisor", "VKS", "Lab"]
categories: ["Notes"]
showToc: true
tocOpen: false
images: ["/images/holodeck-power/share.jpg"]
params:
  seoDescription: "Arrêt et démarrage complets d'un lab Holodeck VCF 9.1 dans l'ordre officiel documenté : configuration, découverte, vérifications, Supervisor, VKS et runtimes VCF."
---

**En bref**

- `holodeck-startup-shutdown` arrête et démarre un lab Holodeck VCF 9.1 dans l'ordre de la documentation VCF 9.1 [*Shutdown and Startup of VMware Cloud Foundation*](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/vcf-shutdown-and-startup.html), avec la méthode documentée pour chaque composant.
- L'outil tourne sur une machine Linux ou directement sur le holorouter, avec le Python déjà installé et rien à ajouter. Le holorouter peut aussi être laissé tranquille : un arrêt et un démarrage ne l'éteignent ni ne l'allument alors jamais.
- L'exécution part d'une configuration vide et couvre la configuration, la découverte, un arrêt et un démarrage. Seuls les vSphere Pods ont été arrêtés de force.
- Avant l'arrêt et après le démarrage, une vérification interroge chaque appliance, les deux runtimes VCF, chaque service qu'ils contiennent et chaque cluster VKS.
- Le module Holodeck du holorouter a ses propres commandes `Stop-HoloDeckInstance` et `Start-HoloDeckInstance`. Elles éteignent les VM avec `Stop-VM`, sans arrêt du système invité, et les rallument avec `Start-VM`. [Comparaison avec les commandes Holodeck](#comparaison-avec-les-commandes-holodeck) montre ce que l'outil fait en plus.
- L'outil n'est pas officiel, n'est ni affilié à Broadcom ni supporté par Broadcom, et sert uniquement au lab. Le code source est sur GitHub : [sorinplaton/holodeck-startup-shutdown](https://github.com/sorinplaton/holodeck-startup-shutdown).

Un lab Holodeck est une instance VCF complète sur quelques serveurs physiques. L'arrêter à la main demande des dizaines d'étapes dans un ordre strict, entre vCenter, NSX, vSAN, les Supervisor et les runtimes VCF, et le redémarrer en demande davantage. `holodeck-startup-shutdown` fait les deux depuis un menu.

L'ordre officiel se trouve dans la documentation VCF 9.1 : [Shutting Down VMware Cloud Foundation](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/vcf-shutdown-and-startup/vcf-shutdown.html) et [Starting Up VMware Cloud Foundation](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-9-0-and-later/9-1/fleet-management/vcf-shutdown-and-startup/sddc-startup.html). L'outil suit ce même ordre et ajoute ses propres vérifications et attentes autour des étapes. Il exécute les étapes documentées par les API de vCenter, NSX, SDDC Manager, VCF Operations et du runtime VCF. Là où il n'existe pas d'API, il utilise les commandes de la documentation et des articles KB de Broadcom, ou demande que l'étape soit faite dans l'interface de VCF Operations.

## Comparaison avec les commandes Holodeck

Le module PowerShell Holodeck du holorouter a son propre arrêt et son propre démarrage, ajoutés dans la [version 9.0.1 de Holodeck](https://vmware.github.io/Holodeck/release_notes) : `Stop-HoloDeckInstance` et `Start-HoloDeckInstance`. La comparaison ci-dessous vient de leur code dans le module installé sur le holorouter de ce lab, version 9.1.0.20, lu dans `/root/.local/share/powershell/Modules/HoloDeck/HoloDeck.psm1`. Ces deux commandes n'ont pas été exécutées sur ce lab.

```powershell
# sur le holorouter, dans pwsh, avec la configuration Holodeck importée
Stop-HoloDeckInstance -InstanceID <id> -Site a
Start-HoloDeckInstance -InstanceID <id> -Site a
```

Les deux commandes éteignent et allument les VM avec `Stop-VM` et `Start-VM` de PowerCLI. `Stop-VM` coupe l'alimentation d'une VM sans demander au système d'exploitation invité de s'arrêter, comme un débranchement de la prise. L'arrêt Holodeck l'utilise pour chaque VM qu'il arrête, appliances comprises.

| | Holodeck `Stop-` / `Start-HoloDeckInstance` | `holodeck-startup-shutdown` |
| --- | --- | --- |
| Arrêt d'une appliance | `Stop-VM`. Par le vCenter de workload : chaque VM allumée sauf les VM du Supervisor. Par le vCenter de gestion : les NSX Edges, le NSX Manager et le vCenter du workload, puis VCF Automation, les nodes VCF Operations, les NSX Edges et le NSX Manager de gestion, SDDC Manager et les nodes du runtime VCF (`vsp-*`). Le vCenter de gestion est arrêté depuis l'hôte ESXi qui l'héberge | un arrêt du système invité, et pour VCF Operations et les deux runtimes VCF leur propre API d'abord. Une VM n'est coupée de force qu'avec `--allow-force-off` ; dans l'exécution enregistrée, seulement les vSphere Pods, qui n'ont pas de système invité |
| vSAN à l'arrêt | les VM ESXi imbriquées sont éteintes avec `Stop-VM` depuis l'hôte cible Holodeck (`Connect-TargetHost`), sans étape vSAN | resynchronisation vérifiée, puis l'assistant vSAN Shutdown Cluster pour le domaine de gestion et `reboot_helper.py prepare` pour un domaine de workload avec Supervisor, comme l'indique la documentation VCF 9.1 |
| vSAN au démarrage | les VM ESXi imbriquées sont allumées depuis l'hôte cible et chacune est testée par ping ou SSH ; un test en échec est journalisé et le démarrage continue. Aucune étape vSAN | Restart Cluster ou `reboot_helper.py recover`, puis HA réactivé |
| Supervisor et VKS | à l'arrêt, les VM du Supervisor sont éteintes après le vCenter de gestion, depuis chaque hôte ESXi avec une connexion root ; les nodes VKS du workload s'éteignent avec les autres VM du vCenter de workload. Au démarrage, les VM du Supervisor du domaine de gestion sont allumées avec toutes les autres VM du vCenter de gestion, sans étape wcp ni control plane | nodes VKS isolés (cordon) et clusters mis en pause, wcp arrêté, le control plane arrêté avant vCenter ; au démarrage, wcp démarré, le control plane allumé depuis son hôte, les clusters relancés et leurs nodes remis en service |
| Runtimes VCF | les nodes `vsp-*` sont éteints par le vCenter de gestion, sans étape propre au runtime ; au démarrage, ils sont allumés avec les autres VM | le runtime arrête ses services par son API (KB 440874), puis les nodes s'arrêtent ; au démarrage, le node du control plane d'abord, puis les workers, et un node créé pendant l'arrêt est trouvé et démarré aussi (KB 440862) |
| Ordre au démarrage | les hôtes imbriqués, puis le vCenter de gestion, démarré depuis l'hôte ESXi qui l'héberge. Dès que ce vCenter accepte une connexion (25 essais au plus), chaque VM éteinte qu'il liste, l'une après l'autre, sans attendre aucun service | l'enregistrement de l'arrêt rejoué à l'envers, niveau par niveau, avec une attente pour chaque service : NSX STABLE, VCF Operations ONLINE, le runtime rétabli, le Supervisor RUNNING et READY |
| Ce qui était éteint avant l'arrêt | démarré comme le reste : le démarrage allume chaque VM éteinte du vCenter de gestion | laissé éteint : le démarrage n'allume que ce que l'enregistrement de l'arrêt indique comme allumé |
| Domaines de workload | l'arrêt se connecte au vCenter de workload nommé dans l'instance Holodeck, puis arrête les VM NSX et vCenter du workload par motif de nom via le vCenter de gestion. Le démarrage ne se connecte qu'au vCenter de gestion : le vCenter, le NSX Manager et les Edges du workload qui y tournent sont démarrés, les VM des hôtes du domaine de workload ne le sont pas | chaque domaine que remonte SDDC Manager, chacun avec sa méthode ; un domaine éteint, comme un emplacement NSX Federation, reste éteint |
| Avant l'arrêt | un compte à rebours de 30 secondes qu'une touche interrompt, seulement avant l'arrêt des VM du vCenter de workload ; aucune vérification de l'état du lab | une vérification de chaque appliance, runtime et cluster VKS, avec `--require-healthy` pour refuser ; des sauvegardes des NSX Manager et de SDDC Manager |
| Après le démarrage | SSH désactivé sur les hôtes du vCenter de gestion | horloges, état de vSAN, minuteur de réparation, réponse de chaque appliance, runtimes rétablis et vérification finale |
| Problèmes connus du lab | aucune étape prévue | tâches de maintenance bloquées levées, ports NSX attribués aux VM éteintes, chaque hôte imbriqué remis sur le serveur physique que désigne sa règle DRS ; un control plane de Supervisor en attente de sa clé est détecté et signalé |
| Simulation et suivi | pas de simulation ; chaque étape est écrite dans le journal Holodeck | `plan` et chaque commande sans `--execute` affichent les étapes ; `status` et une page web avec le journal en direct |

Là où les commandes Holodeck suffisent : elles sont déjà sur le holorouter, ne demandent ni réglage au-delà de l'import de la configuration Holodeck, ni fichier de mots de passe, et partent de l'instance Holodeck telle qu'elle a été déployée. Un lab reconstruit souvent peut se contenter d'une coupure rapide. Un lab qui doit revenir avec ses Supervisor, ses clusters VKS et ses runtimes VCF en état de marche a besoin de l'ordre que documente Broadcom : des arrêts propres des appliances, et vSAN arrêté par sa propre procédure. L'outil suit cet ordre.

## Démarrage rapide

Ces étapes mènent une copie téléchargée de l'outil jusqu'à un arrêt et un démarrage complets. Les sections suivantes expliquent chaque étape ; la même page se trouve dans le repo : [docs/quick-start.md](https://github.com/sorinplaton/holodeck-startup-shutdown/blob/main/docs/quick-start.md).

| Étape | Commande | Modifie le lab | Durée sur ce lab |
| --- | --- | --- | --- |
| 1. Décompresser et tester | `sh tools/check.sh` | non | 1 min |
| 2. [Configuration](#premier-lancement--la-configuration) : découverte et mots de passe | `init` | non | environ 4 min |
| 3. [Vérification](#la-vérification-avant-larrêt) et simulation | `health`, `plan` | non | quelques minutes |
| 4. [Arrêt](#larrêt) | `shutdown --execute` | oui | 50 à 80 min |
| 5. [Démarrage](#le-démarrage) | `start --execute` | oui | environ 2 h |

Sur GitHub, **Code → Download ZIP** donne l'outil sans git ; le fichier est ensuite copié sur la machine qui le lance (les [Prérequis](#prérequis) listent ce qu'il lui faut) :

```sh
unzip holodeck-startup-shutdown-main.zip
cd holodeck-startup-shutdown-main
sh tools/check.sh                                       # tests hors ligne, finit par OK
python3 -I ./holodeck-startup-shutdown init             # configuration : cible externe, SDDC Manager, découverte
export HSS_OUTER_PASSWORD='...'                         # mot de passe de l'ESXi ou du vCenter externe, sinon chaque commande le demande
python3 -I ./holodeck-startup-shutdown health           # chaque appliance, runtime et cluster VKS répond
python3 -I ./holodeck-startup-shutdown plan             # lecture seule : ce que feraient un arrêt et un démarrage
python3 -I ./holodeck-startup-shutdown shutdown --execute --require-healthy
python3 -I ./holodeck-startup-shutdown start --execute
```

- `init` demande le FQDN de SDDC Manager (par défaut `sddcmanager-a.site-a.vcf.lab`), l'utilisateur de l'API (par défaut `admin@local`) et son mot de passe, puis écrit dans `~/vcf-passwords.json` les mots de passe que stocke SDDC Manager. Après une rotation des mots de passe, `passwords-export --force` pose les trois mêmes questions et écrit de nouveau le fichier.
- Sans `--execute`, `shutdown` et `start` affichent seulement leur plan.
- En SSH, une exécution lancée à l'invite s'arrête quand la session tombe. Une longue exécution passe en arrière-plan avec `HSS_OUTER_PASSWORD` exporté et `--yes`, qui saute la confirmation : `nohup python3 -I ./holodeck-startup-shutdown shutdown --execute --yes --require-healthy > run.out 2>&1 &`. Elle peut aussi se lancer depuis la [page web](#suivre-lexécution-sur-la-page-web).
- Après une coupure de courant, il n'y a pas d'enregistrement d'arrêt : le démarrage se lance donc avec `start --execute --cold`.
- Un ZIP n'a pas d'historique git : une mise à jour est un nouveau download, pas un `git pull`.

## Où tourne l'outil

L'outil se lance depuis l'un de deux endroits : un jumphost, c'est-à-dire n'importe quelle machine Linux avec une route vers le lab, ou le holorouter lui-même. Chaque commande de l'outil est la même dans les deux cas. La préparation diffère, ainsi que quelques comportements autour du holorouter.

### Prérequis

Ces besoins concernent la machine qui lance l'outil. L'exécution de cet article a utilisé un jumphost Ubuntu.

| Besoin | Détail |
| --- | --- |
| Réseau | La machine atteint les réseaux Holodeck par le holorouter (`10.1.1.0/24` pour le site A) ainsi que l'hôte ESXi ou le vCenter externe. La VM console Holodeck convient, tout comme un jumphost avec une route vers le holorouter, et le holorouter lui-même aussi. |
| Python | 3.11 ou plus récent, bibliothèque standard seulement. L'outil parle lui-même aux API vSphere et vSAN et n'a donc besoin ni de `govc` ni de `pyVmomi`. Ubuntu 22.04 fournit la 3.10, trop ancienne ; Ubuntu 24.04 et les versions suivantes conviennent. |
| Client OpenSSH | 8.4 ou plus récent. L'outil se connecte aux appliances avec leurs mots de passe par `SSH_ASKPASS`, et n'a donc besoin ni de clé SSH ni de `sshpass`. |
| `git` | Pour cloner le repo ; inutile avec le download ZIP. |
| Compte externe | Un utilisateur de l'hôte ESXi ou du vCenter externe qui peut allumer et éteindre les VM Holodeck et, sur un vCenter, les migrer. L'exécution de cet article a utilisé l'administrateur du vCenter. |
| Mots de passe VCF | Le mot de passe d'un utilisateur de l'API de SDDC Manager, `admin@local` par défaut. La configuration lit les autres mots de passe dans SDDC Manager. Un fichier JSON obtenu autrement convient aussi : voir [Le fichier des mots de passe](#le-fichier-des-mots-de-passe). |

Un vCenter 9.1 verrouille son compte root après trois échecs de connexion, et le verrou reste jusqu'à sa levée à la main. La découverte essaie un seul mot de passe root par vCenter, et la configuration prend ce mot de passe dans SDDC Manager. Un mot de passe root de vCenter changé en dehors de SDDC Manager doit donc être donné dans un fichier de mots de passe supplémentaire avant le premier lancement, listé en premier : `init --passwords extra.json --passwords export.json`, où l'export vient de `passwords-export`. Les détails sont dans [Le fichier des mots de passe](#le-fichier-des-mots-de-passe).

### Ce qui diffère entre les deux chemins

| | Depuis un jumphost | Depuis le holorouter |
| --- | --- | --- |
| Paquets à installer | `git`, `python3`, `openssh-client` | aucun : Python 3.11, OpenSSH 9.1 et git sont déjà là |
| Où les commandes sont saisies | le shell d'un utilisateur sur le jumphost | root sur le holorouter, par SSH |
| Réseau | une route vers les réseaux du lab par le holorouter, et l'accès à l'hôte ESXi ou au vCenter externe | rien à ajouter : le holorouter atteint les deux |
| La VM du holorouter | éteinte en dernier à l'arrêt et allumée en premier au démarrage, sauf si elle est [laissée tranquille](#laisser-le-holorouter-tranquille) | toujours laissée tranquille, détecté par l'outil |
| Questions de la configuration et du menu | la configuration demande s'il faut laisser le holorouter tranquille, et l'entrée d'arrêt du menu demande s'il faut le laisser allumé | aucune des deux questions n'est posée |
| Page web | `http://127.0.0.1:8765/` sur le jumphost | la même adresse par un tunnel SSH |
| Exécutions longues | le menu ou une commande dans un terminal local | la page web ou `nohup`, car l'exécution s'arrête avec la session SSH |

## Installation

Le [Démarrage rapide](#démarrage-rapide) utilise le download ZIP. Les étapes ci-dessous clonent le repo avec git, pour que `git pull` le mette à jour.

### Depuis un jumphost

Le jumphost a besoin de Python 3.11 ou plus récent, d'un client OpenSSH et de git (les détails sont dans les [Prérequis](#prérequis)). Ces commandes valent pour Ubuntu 24.04 ou plus récent, saisies par un utilisateur normal sur le jumphost. Sur une autre distribution, les mêmes paquets viennent de son gestionnaire de paquets.

```sh
# sur le jumphost
sudo apt update
sudo apt install -y git python3 openssh-client
git clone https://github.com/sorinplaton/holodeck-startup-shutdown.git
cd holodeck-startup-shutdown
./tools/check.sh                                 # tests hors ligne, se termine par OK
python3 -I ./holodeck-startup-shutdown           # le menu ; le premier lancement ouvre la configuration

# les mêmes actions en commandes
export HSS_OUTER_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown plan                 # lecture seule
python3 -I ./holodeck-startup-shutdown shutdown --execute
python3 -I ./holodeck-startup-shutdown start --execute
python3 -I ./holodeck-startup-shutdown web                  # http://127.0.0.1:8765/
```

Les tests hors ligne rejouent des réponses d'API enregistrées et n'ont donc besoin d'aucun lab. La configuration demande que le lab soit en marche.

- `./tools/check.sh` : le lint et les tests hors ligne. Le script ne touche ni au réseau ni au lab.
- `python3 -I` : le mode isolé de Python. Il ignore les variables d'environnement `PYTHON*` et les site-packages de l'utilisateur, donc seuls la bibliothèque standard et le clone sont chargés.
- `./holodeck-startup-shutdown` : le lanceur à la racine du clone. Un mot à la suite (`plan`, `shutdown`, `start`, `web`) est une commande ; sans rien, le menu s'ouvre.
- `HSS_OUTER_PASSWORD='...'` : le mot de passe de la cible externe, l'hôte ESXi ou le vCenter qui fait tourner les VM Holodeck, à la place des points. Les commandes le lisent dans cette variable, ou le demandent dans un terminal si elle est vide ; l'outil ne l'enregistre jamais.
- `--execute` : sans cette option, `shutdown` et `start` affichent seulement leur plan. Avec elle, ils demandent une confirmation à taper, puis s'exécutent.

### Lancer l'outil sur le holorouter

Le holorouter tourne sous Photon OS 5 et fournit Python 3.11, OpenSSH 9.1 et git. L'outil n'a besoin de rien d'autre. Il n'utilise que la bibliothèque standard de Python : il n'y a donc aucun paquet à installer et pas de `pip`. Le holorouter atteint aussi les réseaux du lab et l'hôte ESXi ou le vCenter externe : l'outil peut donc y tourner sans jumphost. La configuration, la récupération des mots de passe, un arrêt, un démarrage et les réparations fonctionnent tous depuis le holorouter. Les commandes sont saisies en root sur le holorouter, par SSH :

```sh
ssh root@<holorouter>

# sur le holorouter : pas d'étape de paquets
git clone https://github.com/sorinplaton/holodeck-startup-shutdown.git
cd holodeck-startup-shutdown
./tools/check.sh                                 # tests hors ligne, se termine par OK
python3 -I ./holodeck-startup-shutdown           # le menu ; le premier lancement ouvre la configuration

# les mêmes actions en commandes
export HSS_OUTER_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown plan                 # lecture seule
nohup python3 -I ./holodeck-startup-shutdown shutdown --execute --yes > run.out 2>&1 &
nohup python3 -I ./holodeck-startup-shutdown start --execute --yes > run.out 2>&1 &
python3 -I ./holodeck-startup-shutdown status               # où en est l'exécution
python3 -I ./holodeck-startup-shutdown web                  # écoute sur 127.0.0.1:8765 du holorouter
```

Sur le holorouter, l'outil laisse toujours le routeur tranquille : il trouve l'adresse du routeur parmi celles de la machine, donc un arrêt ne l'éteint pas et un démarrage ne l'allume pas.

La page web écoute sur 127.0.0.1 ; depuis une autre machine, elle est accessible par un tunnel SSH : `ssh -L 8765:127.0.0.1:8765 root@<holorouter>`, puis `http://127.0.0.1:8765/`. Une exécution lancée depuis la page web est un processus à part et survit à une session SSH coupée. Une exécution lancée à l'invite SSH s'arrête avec la session, sauf si elle est lancée avec `nohup`, comme ci-dessus.

- `<holorouter>` : l'adresse du holorouter vue depuis la machine où `ssh` est saisi.
- `nohup ... > run.out 2>&1 &` : l'exécution passe en arrière-plan et survit à la fin de la session SSH. Sa sortie va dans `run.out`, dans le répertoire courant.
- `--yes` : pas de demande de confirmation, à laquelle une exécution en arrière-plan ne pourrait pas répondre.
- `status` : la tâche, son étape en cours, l'enregistrement de l'arrêt et l'état d'alimentation des VM Holodeck.
- `ssh -L 8765:127.0.0.1:8765` : redirige le port 8765 de la machine locale vers le port 8765 du 127.0.0.1 du holorouter, où écoute la page web.

### Les commandes qui diffèrent

Les commandes dont un chemin a besoin et pas l'autre :

```sh
# jumphost seulement
sudo apt update
sudo apt install -y git python3 openssh-client
python3 -I ./holodeck-startup-shutdown shutdown --execute --leave-router    # facultatif
python3 -I ./holodeck-startup-shutdown start --execute --leave-router       # facultatif

# holorouter seulement
ssh root@<holorouter>
nohup python3 -I ./holodeck-startup-shutdown shutdown --execute --yes > run.out 2>&1 &
ssh -L 8765:127.0.0.1:8765 root@<holorouter>      # depuis la machine qui a le navigateur
```

Le holorouter n'a besoin ni de `apt` ni de `--leave-router` : Photon OS 5 fournit déjà git, Python et OpenSSH, et l'outil n'éteint ni n'allume jamais la machine sur laquelle il tourne.

### Fichiers, mot de passe externe et mises à jour

La configuration est écrite dans `~/.config/holodeck-startup-shutdown/config.toml` et ne contient aucun mot de passe. L'inventaire, l'enregistrement de l'arrêt et le journal vont dans `~/.local/state/holodeck-startup-shutdown/`.

Les commandes prennent le mot de passe externe dans `HSS_OUTER_PASSWORD`, ou dans un fichier lisible par votre seul utilisateur, indiqué par `password_file` sous `[outer]` dans la configuration. Le menu le demande une fois par session.

Chaque entrée du menu existe aussi en commande, par exemple `init`, `plan`, `status`, `health`, `services` et `web`. Chaque étape et le document ou la KB Broadcom qu'elle suit sont listés dans [docs/steps.md](https://github.com/sorinplaton/holodeck-startup-shutdown/blob/main/docs/steps.md).

Pour mettre à jour un clone, lancez `git pull` dedans ; une copie ZIP se met à jour par un nouveau download. Pour le retirer, supprimez le clone et les deux répertoires ci-dessus.

## Premier lancement : la configuration

Lancé sans argument dans un terminal, l'outil affiche un menu. Au premier lancement, il propose la configuration.

Les captures d'écran de cette section viennent de [l'exécution enregistrée](#lexécution-enregistrée).

**Saisi sur le jumphost** (même commande sur le holorouter) :

```sh
python3 -I ./holodeck-startup-shutdown            # le menu ; la configuration seule est la commande init
```

Sur le holorouter, la configuration saute sa dernière question, car le routeur y est toujours laissé tranquille.

![Le premier lancement de holodeck-startup-shutdown : un avertissement, une note indiquant que la configuration demande où tournent les VM Holodeck et le mot de passe admin@local de SDDC Manager, et la question Run the setup now](/images/holodeck-power/first-run.webp)

La configuration demande où tournent les VM Holodeck (un hôte ESXi ou un vCenter), son adresse, l'utilisateur et le mot de passe. Le mot de passe est saisi sans écho et n'est pas enregistré ; la configuration se connecte une fois pour le vérifier. Avec un vCenter comme cible externe, elle demande aussi si un démarrage garde chaque hôte imbriqué sur son hôte physique. Viennent ensuite l'adresse du holorouter, la proposition de récupérer les mots de passe dans SDDC Manager, le FQDN de SDDC Manager, l'utilisateur de l'API (`admin@local` par défaut) et son mot de passe. Ce que la configuration fait avec ce compte est décrit [plus bas](#comment-la-configuration-récupère-les-mots-de-passe). Un fichier de mots de passe supplémentaire déjà listé dans la configuration, qui contient un mot de passe changé depuis l'export, comme un mot de passe root de vCenter, est conservé et lu en premier.

Les quatre dernières questions règlent le comportement : démarrer ou non VCF Automation au démarrage, autoriser ou non les réparations automatiques (un redémarrage de vpxd, de spherelet ou de la VM du Supervisor), autoriser ou non les arrêts forcés, et laisser ou non le holorouter de côté. Dans cette exécution, les réponses ont été oui, oui, non et non.

![Les questions de la configuration : cible vcenter à 10.0.6.21, la connexion administrateur vérifiée, les hôtes imbriqués gardés sur l'hôte de leur règle DRS, l'adresse du holorouter, les mots de passe lus dans SDDC Manager (42 identifiants de 24 composants écrits dans ~/vcf-passwords.json), puis VCF Automation oui, réparations oui, arrêts forcés non, holorouter non laissé de côté](/images/holodeck-power/setup.webp)

### Comment la configuration récupère les mots de passe

En plus du mot de passe de la cible externe, la configuration a besoin d'un seul compte SDDC Manager : le FQDN, l'utilisateur de l'API et le mot de passe demandés plus haut, ce dernier saisi sans écho. Avec ce compte, elle fait quatre choses :

1. Elle résout le FQDN de SDDC Manager par le DNS du lab, sur le holorouter.
2. Elle demande un token à SDDC Manager avec ce compte (`POST /v1/tokens`).
3. Elle lit le magasin d'identifiants de SDDC Manager (`GET /v1/credentials`), page après page.
4. Elle écrit les comptes qui ont un mot de passe, ainsi que le compte utilisé, dans `~/vcf-passwords.json`, lisible par l'utilisateur seul (mode 600).

Sur ce lab, le fichier contient 42 identifiants pour 24 composants. Ensuite, chaque commande lit les mots de passe dans ce fichier au moment de l'exécution. L'outil n'en garde aucune autre copie.

La configuration peut aussi tourner sans question. Avec le mot de passe externe dans `HSS_OUTER_PASSWORD` et le mot de passe `admin@local` dans `HSS_SDDC_PASSWORD`, `init --yes` récupère les mots de passe de la même façon. Un premier lancement demande aussi l'adresse externe en option, car elle n'a pas de valeur par défaut :

```sh
export HSS_OUTER_PASSWORD='...' HSS_SDDC_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown init --yes --outer-url <adresse>
```

- `HSS_OUTER_PASSWORD` : le mot de passe de la cible externe, l'hôte ESXi ou le vCenter qui fait tourner les VM Holodeck.
- `HSS_SDDC_PASSWORD` : le mot de passe `admin@local` de SDDC Manager.
- `--outer-url` : l'adresse de la cible externe, une adresse IP ou un nom, par exemple `--outer-url 10.0.6.21`. L'outil s'en sert pour éteindre et allumer les VM Holodeck (le holorouter et les hôtes ESXi imbriqués).
- `--yes` : toutes les autres questions prennent leur valeur par défaut. Pour la cible externe, les valeurs par défaut sont un vCenter et l'utilisateur `administrator@vsphere.local`. `--outer-kind esxi` passe à un hôte ESXi seul avec l'utilisateur `root`, et `--outer-user` désigne un autre utilisateur.

### Le fichier des mots de passe

La configuration écrit le fichier. Après une rotation des mots de passe, `passwords-export` l'écrit de nouveau, et n'écrase un fichier existant qu'avec `--force`. Dans un terminal, la commande demande le FQDN ou l'adresse de SDDC Manager (celui de la configuration, sinon `sddcmanager-a.site-a.vcf.lab`), l'utilisateur de l'API (`admin@local`) et le mot de passe ; Entrée garde la valeur par défaut :

```sh
python3 -I ./holodeck-startup-shutdown passwords-export --force
```

Dans un script, `--yes` saute les questions : l'outil prend `--sddc` et `--user` ou leurs valeurs par défaut, le mot de passe dans `HSS_SDDC_PASSWORD`, et écrit `--out` (par défaut `~/vcf-passwords.json`) :

```sh
HSS_SDDC_PASSWORD='...' python3 -I ./holodeck-startup-shutdown passwords-export --yes --sddc sddcmanager-a.site-a.vcf.lab --out ~/vcf-passwords.json --force
```

`passwords-export` fait les deux appels à l'API de SDDC Manager [décrits plus haut](#comment-la-configuration-récupère-les-mots-de-passe). Les mêmes appels avec curl donnent un fichier que l'outil lit tel quel. Ils demandent `curl` et `jq`. `curl -sk` est silencieux et accepte le certificat du lab sans le vérifier, les points remplacent le mot de passe `admin@local`, `jq -r .accessToken` extrait le token de la réponse, et `umask 077` rend le fichier lisible par son seul propriétaire :

```sh
SDDC=sddcmanager-a.site-a.vcf.lab
TOKEN=$(curl -sk -X POST "https://$SDDC/v1/tokens" -H 'Content-Type: application/json' \
  -d '{"username":"admin@local","password":"..."}' | jq -r .accessToken)
(umask 077; curl -sk "https://$SDDC/v1/credentials" -H "Authorization: Bearer $TOKEN" > ~/vcf-passwords.json)
```

Sur ce lab, la réponse liste 60 comptes : les hôtes ESXi, les vCenter (root et l'administrateur SSO), les NSX Manager et les NSX Edge. Les comptes de service reviennent sans mot de passe et sont ignorés. SDDC Manager ne stocke ni ses propres comptes `root` et `vcf`, ni le compte `admin` de VCF Operations, ni `vmware-system-user` sur les nodes des runtimes VCF. Pour ceux-là, l'outil utilise le mot de passe par défaut de Holodeck, `VMware123!VMware123!`. S'ils diffèrent, ils vont dans un second fichier au même format, que l'outil lit en premier. En ligne de commande : `init --passwords extra.json --passwords export.json`.

Dans un navigateur, le VCF Installer affiche chaque mot de passe généré pendant le déploiement, avec un bouton de copie et une note indiquant qu'il ne sera plus visible ensuite. Après le déploiement, Broadcom ne documente aucune page qui les affiche : en VCF 9.0, la page des mots de passe de Fleet Management dans VCF Operations liste les comptes sans leurs valeurs (KB 410920). L'API est donc le moyen de reconstituer le fichier. Dans un lab Holodeck, chaque composant démarre avec le mot de passe de la configuration Holodeck, `VMware123!VMware123!` par défaut.

### Laisser le holorouter tranquille

Par défaut, un arrêt depuis un jumphost éteint le holorouter en dernier et un démarrage l'allume en premier. Avec `leave_router = true` sous `[behaviour]` dans la configuration, un oui à la question de la configuration, ou `--leave-router` sur `shutdown` et `start`, l'outil n'éteint ni n'allume jamais le routeur. Un démarrage demande alors que le routeur tourne déjà et refuse s'il ne répond pas aux requêtes DNS.

Sans `--execute`, `shutdown` affiche seulement son plan, et la fin de ce plan montre ce qui arrive au routeur. Les trois cas ci-dessous portent sur le même lab et le même plan en 22 étapes. Seules les dernières lignes changent.

**Saisi sur le jumphost**, routeur compris (comportement par défaut) :

```bash
python3 -I ./holodeck-startup-shutdown shutdown
```

```text
  22. vSAN: resync 0, then vSAN Shutdown Cluster (the vSphere Client wizard, VCF 9.1); it also shuts down vc-mgmt-a; hosts holo-esx-01a, holo-esx-02a, holo-esx-03a, holo-esx-04a

last: holorouter-9.1.0.0912
```

La VM du routeur est éteinte après la dernière étape, par le vCenter externe.

**Saisi sur le jumphost**, routeur laissé tranquille :

```bash
python3 -I ./holodeck-startup-shutdown shutdown --leave-router
```

```text
  22. vSAN: resync 0, then vSAN Shutdown Cluster (the vSphere Client wizard, VCF 9.1); it also shuts down vc-mgmt-a; hosts holo-esx-01a, holo-esx-02a, holo-esx-03a, holo-esx-04a

last: -
The holorouter stays on: leave_router is set.
```

**Saisi sur le holorouter**, sans option :

```bash
python3 -I ./holodeck-startup-shutdown shutdown
```

```text
  22. vSAN: resync 0, then vSAN Shutdown Cluster (the vSphere Client wizard, VCF 9.1); it also shuts down vc-mgmt-a; hosts holo-esx-01a, holo-esx-02a, holo-esx-03a, holo-esx-04a

last: -
The holorouter stays on: the tool runs on the holorouter.
```

Sur le holorouter, l'outil détecte que l'adresse du routeur est celle de sa propre machine et le laisse tranquille de lui-même, si bien que `--leave-router` n'y change rien. Le plan de `start` suit la même règle : sa première étape nomme la VM du routeur quand l'outil l'allume, et affiche `1. router: left alone (...); it must be running` quand il ne l'allume pas.

## L'exécution enregistrée

L'exécution ci-dessous a été enregistrée sur un lab Holodeck en VCF 9.1 :

| Domaine | Contenu |
| --- | --- |
| Management `mgmt-a` | 4 hôtes imbriqués, vSAN, un Supervisor avec un cluster VKS, le runtime des services VCF (7 nodes au début de l'exécution), VCF Automation (1 node), VCF Operations, SDDC Manager, NSX Manager, deux edges NSX |
| Workload `wld01-a` | 3 hôtes imbriqués, vSAN, un Supervisor avec deux clusters VKS, deux edges NSX ; son vCenter et son NSX Manager tournent dans le domaine de management |
| Workload `wld03-a` | éteint pendant toute l'exécution (un emplacement NSX Federation) ; l'outil le laisse éteint |

Les hôtes imbriqués tournent sur un vCenter avec deux serveurs Dell, et l'outil tourne sur un jumphost Linux qui atteint le lab par le routeur Holodeck.

| Phase | Résultat |
| --- | --- |
| Configuration et découverte | 2 domaines, 2 Supervisor, 3 clusters VKS, 2 runtimes VCF |
| Vérification | tout ce qui est allumé répond |
| Arrêt | aucune erreur ; seuls les vSphere Pods arrêtés de force |
| Démarrage | les deux Supervisor, les deux runtimes et tous les clusters VKS revenus |
| Vérification | tout ce qui est allumé répond |

## La découverte

La découverte est en lecture seule. Elle demande à SDDC Manager les domaines, les clusters, les hôtes et les NSX Manager, à chaque vCenter son Supervisor et ses clusters VKS, et au vCenter externe les VM Holodeck. Elle liste aussi ce qu'elle ne gère pas : les hôtes imbriqués hors de tout domaine, laissés tels quels, et les appliances NSX que SDDC Manager ne connaît pas, comme un Global Manager NSX Federation, qu'elle arrête et démarre comme de simples VM. La découverte se connecte aussi à la cible externe : la commande seule demande donc le mot de passe externe, dans `HSS_OUTER_PASSWORD` ou dans le `password_file` de la configuration.

Dans cette exécution, la découverte faisait partie de la configuration. Ensuite, c'est l'entrée 8 du menu, ou la commande.

**Saisi sur le jumphost** (même commande sur le holorouter) :

```sh
python3 -I ./holodeck-startup-shutdown discover
```

![Le résultat de la découverte : le domaine de management avec 4 hôtes et un Supervisor RUNNING/READY avec un cluster VKS, wld01-a avec 3 hôtes et deux clusters VKS, wld03-a avec son vCenter éteint, le runtime des services VCF avec 7 nodes, VCF Automation avec 1 node, VCF Operations, les trois hôtes imbriqués hors domaine laissés tels quels, et deux appliances NSX absentes de SDDC Manager arrêtées et démarrées comme de simples VM](/images/holodeck-power/discovery.webp)

Le résultat est enregistré comme inventaire. La configuration affiche ensuite le plan d'arrêt (en lecture seule) et ouvre le menu.

![Le menu : plan, arrêt, démarrage, démarrage après une coupure de courant, état et vérification, services des runtimes VCF, contrôle et réparations du Supervisor, réactivation VKS, découverte, configuration, page web et sortie](/images/holodeck-power/menu.webp)

## La vérification avant l'arrêt

**Saisi sur le jumphost** (même commande sur le holorouter) :

```sh
python3 -I ./holodeck-startup-shutdown status
python3 -I ./holodeck-startup-shutdown health
```

L'entrée 5 du menu, utilisée dans cette exécution, lance les deux : `status`, puis `health`, qui envoie à chaque appliance une requête à laquelle elle doit répondre : une connexion vCenter, l'état de configuration et Kubernetes du Supervisor, l'état du cluster NSX, l'état du cluster VCF Operations et un appel à l'API de SDDC Manager. Pour chaque runtime VCF, elle appelle l'API du runtime et vérifie qu'il s'est rétabli après son dernier démarrage : nodes Ready, aucun cordonné, pas de power-off marker. Pour chaque cluster VKS, elle vérifie le cluster et chaque node.

![La vérification avant l'arrêt : les VM externes allumées, puis vCenter, Supervisor et NSX ok pour les deux domaines, VCF Operations ONLINE, SDDC Manager qui répond, les deux runtimes VCF rétablis, les trois clusters VKS Provisioned avec chaque node Ready, et All answering](/images/holodeck-power/health-before.webp)

### Les services des runtimes VCF

`health` liste aussi chaque service du runtime des services de gestion VCF et de VCF Automation, et la commande `services` (entrée `s` du menu, ou le bouton Check services de la page web) les détaille. Elle lit l'API du runtime sur le port 5480 avec le même compte que l'arrêt du runtime, sans SSH. Pour chaque service, elle donne l'état et la version, ainsi que le résultat des vérifications que le runtime fait sur lui-même. Elle liste aussi les nodes avec leurs conditions : Ready, pression disque, mémoire ou PID, erreurs d'E/S, arrêt XFS et blocage du noyau.

**Saisi sur le jumphost** (même commande sur le holorouter) :

```sh
python3 -I ./holodeck-startup-shutdown services
```

Un service qui n'est pas Running, une vérification critique en échec ou un node en difficulté compte comme en panne. Une vérification non critique en échec est un avertissement : elle est affichée, ne bloque jamais un arrêt et ne fait jamais échouer un démarrage. Sur ce lab en VCF 9.1.2, la vérification a trouvé les onze services Running et 42 vérifications sur 43 réussies. Le seul échec était une vérification non critique de fluentd. VCF Automation était éteint pendant cette vérification :

```text
VCF management services (vsp-01a): WARN  11/11 services Running, 42/43 checks pass (0 critical, 1 noncritical failing), 8/8 nodes healthy
  API on 10.1.1.141
  vsp                      warn   Running, 9.1.2.0.25927683, 27 check(s); noncritical check platform-statefulsets-fluentd-core failing (601x): ...
  ops-logs                 ok     Running, 9.1.2.0.25946738, 0 check(s)
  ...
  vcf-fleet-lcm            ok     Running, 9.1.2.0.25936692, 1 check(s)
  vcf-obs-data-platform    ok     Running, 9.1.2.0.25946711, 12 check(s)
  vcf-sddc-lcm             ok     Running, 9.1.2.0.25936689, 1 check(s)
  vidb                     ok     Running, 9.1.2.0.25924814, 2 check(s)
  nodes                    ok     8 node(s) Ready, no problem condition

VCF Automation (auto-platform-a): OFF  no node VM powered on
```

## L'arrêt

Cette exécution a utilisé l'entrée 2 du menu. Avec les réponses données ici, elle équivaut à cette commande.

**Saisi sur le jumphost** (même commande sur le holorouter, où le routeur reste allumé à la fin) :

```sh
python3 -I ./holodeck-startup-shutdown shutdown --execute --require-healthy
```

L'entrée du menu affiche d'abord le plan, puis pose ses questions : vérifier d'abord et refuser si quelque chose ne va pas (oui par défaut, `--require-healthy`), arrêter de force une VM dont l'arrêt propre ne se termine pas (non par défaut, `--allow-force-off`), et sauvegarder d'abord les NSX Manager et SDDC Manager (oui par défaut ; un non ajoute `--no-backups`). Sur un jumphost dont la configuration ne laisse pas déjà le routeur tranquille, une dernière question propose de laisser le holorouter allumé (non par défaut, `--leave-router`). Une confirmation à taper vient en dernier.

![Les questions de l'arrêt : vérification d'abord, pas d'arrêt forcé, sauvegardes NSX et SDDC Manager, et le holorouter qui n'est pas laissé allumé](/images/holodeck-power/shutdown-questions.webp)

Le domaine de workload s'arrête en premier, puis le domaine de management, dans l'ordre de la documentation VCF 9.1.

### VKS et les Supervisor

Chaque node VKS est cordonné, le service du Supervisor (wcp) s'arrête sur le vCenter, et chaque cluster VKS est mis en pause. Le délai de réparation des objets vSAN passe à 1 440 minutes pendant l'arrêt, afin qu'un hôte qui revient en retard ne déclenche pas de reconstruction.

![La préparation VKS : les nodes de demo-vks-cluster, overlay-public et mon-mgmt cordonnés, wcp arrêté sur les deux vCenter, les trois clusters en pause et le délai de réparation vSAN passé de 60 à 1440 minutes](/images/holodeck-power/shutdown-vks.webp)

### Le domaine de workload

Le control plane du Supervisor, les workers et control planes VKS, les vSphere Pods (arrêtés de force : ils n'ont pas de système invité), les edges NSX et le NSX Manager du domaine s'arrêtent dans cet ordre. Pour un domaine de workload avec un Supervisor, la documentation VCF 9.1 met vSAN en sommeil avec `reboot_helper.py prepare` et le mode maintenance, et l'outil utilise cette méthode. Les hôtes s'éteignent une fois le cache vSAN vidé, et le vCenter du domaine s'arrête en dernier.

![L'arrêt de wld01-a : workers et control planes VKS, 21 vSphere Pods, les edges NSX et le NSX Manager, vSAN préparé, le cache vidé, les hôtes éteints, et le vCenter arrêté en dernier](/images/holodeck-power/shutdown-wld01.webp)

### VCF Automation

VCF 9.1 ne documente l'arrêt de VCF Automation que dans l'interface de VCF Operations. Dans un terminal, l'outil affiche le chemin exact dans cette interface et attend, puis vérifie les VM. Taper `tool` rend la main à l'outil, qui demande au runtime d'arrêter ses services par sa propre API (KB Broadcom 440874) avant d'arrêter le node. Cette exécution a utilisé `tool`.

![L'étape VCF Automation : le chemin dans VCF Operations Build, Lifecycle, VCF Management Components, Components, VCF Automation, Actions, State management, Power off ; la réponse tool ; la tâche d'arrêt du runtime soumise, en cours puis réussie ; puis le node arrêté](/images/holodeck-power/shutdown-vcf-automation.webp)

### Le domaine de management

Le control plane du Supervisor du domaine de management, son cluster VKS et ses 9 vSphere Pods s'arrêtent avant VCF Automation, dans le même ordre que dans le domaine de workload. Après VCF Automation, le collecteur VCF Operations et le serveur de licences s'arrêtent. Le runtime des services VCF arrête ses services par son API, puis ses nodes s'arrêtent. VCF Operations passe hors ligne avant l'arrêt de son node, et les edges NSX, le NSX Manager et SDDC Manager suivent.

Juste avant l'arrêt de vSAN, l'outil arrête toute VM encore allumée. Dans cette exécution, il a trouvé un node du runtime créé pendant l'arrêt par le Cluster API du runtime. L'assistant vSAN Shutdown Cluster, appelé par son API, arrête vSAN, le vCenter de management et les hôtes. Le routeur s'arrête en dernier, et l'outil vérifie que chaque VM du lab est éteinte.

![L'arrêt du domaine de management : la tâche d'arrêt du runtime des services VCF réussie, ses nodes arrêtés, VCF Operations mis hors ligne puis arrêté, edges, NSX Manager et SDDC Manager arrêtés, un node de runtime en trop arrêté, le vSAN Shutdown Cluster avec vc-mgmt-a, le routeur, et l'arrêt terminé](/images/holodeck-power/shutdown-mgmt.webp)

## Le démarrage

Cette exécution a utilisé l'entrée 3 du menu, qui correspond à cette commande.

**Saisi sur le jumphost** (même commande sur le holorouter, qui tourne déjà et n'est pas allumé par l'outil) :

```sh
python3 -I ./holodeck-startup-shutdown start --execute
```

L'entrée du menu affiche le plan, puis demande s'il faut aussi démarrer VCF Automation (`--with-automation`) et s'il faut autoriser les réparations (`--allow-repairs`). Les deux sont aussi des réglages de la configuration.

Le démarrage rejoue l'enregistrement de l'arrêt à l'envers et ne démarre que ce qui tournait au moment de l'arrêt.

![Le plan de démarrage : le routeur, puis mgmt-a avec ses hôtes, le vCenter de management qui démarre seul, le vSAN Restart Cluster et chaque VM enregistrée par niveau, puis wld01-a avec reboot_helper recover, et les vérifications finales](/images/holodeck-power/start-plan.webp)

### Le domaine de management

Les hôtes s'allument, et chaque hôte imbriqué reste sur le serveur physique que nomme sa règle DRS VM-to-host. Le vCenter de management démarre seul sur son hôte, comme l'assistant vSAN l'a prévu. Dès que le service vSAN health du vCenter répond, Restart Cluster ramène vSAN et active HA.

SDDC Manager démarre ensuite, puis NSX Manager (l'outil attend que le cluster soit STABLE), les edges, VCF Operations (remis ONLINE) et le runtime des services VCF : son node de control plane d'abord, puis ses workers. Un node du runtime créé après l'enregistrement de l'arrêt est démarré aussi ; resté éteint, il ferait attendre le runtime indéfiniment (KB Broadcom 440862). VCF Automation passe par la même étape dans l'interface de VCF Operations qu'à l'arrêt.

![Le démarrage du domaine de management : hôtes allumés, le vCenter de management qui démarre seul, le vSAN Restart Cluster, SDDC Manager, NSX STABLE, edges, VCF Operations en ligne, le control plane du runtime puis les workers, et l'étape VCF Automation dans l'interface](/images/holodeck-power/start-mgmt.webp)

### Le domaine de workload

Le vCenter du domaine démarre d'abord, puis ses hôtes, chacun déplacé sur le serveur que nomme sa règle DRS. vSAN revient avec `reboot_helper.py recover`. Au démarrage, les hôtes lancent des tâches de mode maintenance qui peuvent rester bloquées. L'outil annule celles qui peuvent l'être et redémarre vpxd pour les autres (une réparation autorisée) avant d'activer HA. NSX Manager et les edges démarrent ensuite.

Avant le démarrage du Supervisor, chaque VM éteinte sur un segment NSX obtient son port NSX sur son hôte. Ensuite wcp démarre, et le control plane du Supervisor est allumé depuis son hôte, comme le décrit la documentation VCF 9.1. Les clusters VKS sortent de pause et leurs nodes sont décordonnés.

![Le démarrage de wld01-a : vCenter, hôtes déplacés par leur règle DRS, reboot_helper recover, vpxd redémarré pour les tâches de démarrage, HA, NSX STABLE, edges, ports NSX pour 12 VM, wcp, le control plane du Supervisor allumé depuis son hôte, RUNNING/READY, et les clusters VKS sortis de pause et décordonnés](/images/holodeck-power/start-wld01.webp)

### Les vérifications

Le démarrage se termine par des vérifications : les horloges, vSAN (pas de congestion, cache vidé, rien d'inaccessible), le délai de réparation remis à 60 minutes, chaque appliance qui répond, les deux runtimes rétablis, et une vérification finale de tout, clusters VKS compris. Les deux avertissements de la fin viennent d'un contrôle de placement : une VM de control plane du Supervisor sur un hôte imbriqué chargé.

![Les vérifications à la fin du démarrage : décalage des horloges, vSAN après le démarrage, le délai de réparation remis, chaque appliance qui répond, les deux runtimes VCF rétablis, la vérification finale, deux avertissements de placement et le démarrage terminé](/images/holodeck-power/start-checks.webp)

## La vérification après le démarrage

De nouveau l'entrée 5 du menu.

**Saisi sur le jumphost** (même commande sur le holorouter) :

```sh
python3 -I ./holodeck-startup-shutdown status
python3 -I ./holodeck-startup-shutdown health
```

![La vérification après le démarrage : chaque appliance, les deux runtimes VCF et les trois clusters VKS ok, et All answering](/images/holodeck-power/health-after.webp)

## Suivre l'exécution sur la page web

**Saisi sur le jumphost** (sur le holorouter, la même commande plus un tunnel SSH) :

```sh
python3 -I ./holodeck-startup-shutdown web

# seulement quand l'outil tourne sur le holorouter, depuis la machine qui a le navigateur
ssh -L 8765:127.0.0.1:8765 root@<holorouter>
```

L'entrée `w` du menu, ou la commande `web`, sert une page sur la machine où tourne l'outil (sur 127.0.0.1, port 8765 par défaut) avec la tâche, son étape en cours, l'enregistrement de l'arrêt, les hôtes de chaque domaine et les logs en direct. La page a aussi les boutons d'arrêt et de démarrage, et le diagnostic et les réparations du Supervisor.

Pendant l'arrêt :

![La page web pendant l'arrêt : tâche shutdown en cours, l'étape en cours, l'enregistrement de l'arrêt encore partiel, wld01-a avec 0 hôte sur 3 allumé, mgmt-a avec 4 sur 4, et les logs en direct](/images/holodeck-power/web-shutdown.webp)

Pendant le démarrage :

![La page web pendant le démarrage : tâche start en cours, en attente du control plane du Supervisor de wld01-a, les hôtes des deux domaines allumés, et les logs du démarrage](/images/holodeck-power/web-start.webp)

## Réparations : supervisor-fix

`supervisor-fix` se lance depuis un jumphost ou depuis le holorouter, avec les mêmes commandes. Dans le menu, c'est l'entrée 6, qui affiche le diagnostic puis propose d'appliquer les corrections proposées. Pour un nom de domaine tel que la découverte le donne (`wld01-a` et `mgmt-a` sur ce lab), la commande vérifie le Supervisor et le vCenter qui l'entoure sans rien modifier. Les vérifications couvrent l'API du vCenter, NSX Manager et les edges, le service wcp, les tâches d'hôte bloquées, les agents HA, les ports et les adaptateurs NSX, les VM du control plane et leur clé, l'état du Supervisor et les clusters VKS. Chaque vérification s'affiche en ok, WARN, FAIL ou BLOCK avec l'identifiant de la correction qui y répond, et la sortie se termine par la liste des corrections proposées.

Avec `--execute`, la commande applique les corrections proposées dans un ordre fixe. `--fix ID[,ID]` n'applique que les corrections nommées et `--list-fixes` affiche les identifiants. Une correction qui redémarre vpxd, spherelet ou la VM du control plane demande aussi `--allow-repairs`, et `--yes` supprime la confirmation. La commande refuse de tourner pendant un arrêt ou un démarrage en cours, et elle ne répare rien tant qu'une vérification est bloquante. Après les corrections, elle relance le diagnostic et indique soit que toutes les vérifications passent, soit lesquelles échouent encore.

**Tâches de mode maintenance des hôtes.** Des hôtes éteints en mode maintenance lancent au boot une tâche `HostPowerMode::maintenance` qui peut rester bloquée. vCenter compte alors l'hôte comme inactif, et les agents HA ne s'installent pas. La vérification échoue quand une telle tâche tourne depuis plus de cinq minutes. La correction `tasks` annule les tâches qui peuvent l'être. S'il en reste, elle lance `vmon-cli -r vpxd` (un redémarrage de vpxd) dans le shell du vCenter et attend l'API du vCenter :

```sh
export HSS_OUTER_PASSWORD='...'
python3 -I ./holodeck-startup-shutdown supervisor-fix wld01-a --execute --fix tasks --allow-repairs --yes
```

Sans `--allow-repairs`, l'outil ne touche pas à vpxd et signale qu'un redémarrage de vpxd effacerait les tâches.

**Un control plane de Supervisor qui attend sa clé.** Après une mise à niveau du vCenter qui laisse le Supervisor sur une version absente du catalogue du vCenter, wcp interrompt chaque synchronisation de ce Supervisor avant d'envoyer la clé du control plane. Au démarrage à froid suivant, la VM du control plane démarre et attend la clé : kubelet et etcd ne démarrent jamais, le Supervisor reste en CONFIGURING, et aucun redémarrage de wcp, d'EAM, de vpxd ou de la VM n'y change rien. La vérification `control plane key` se connecte à chaque VM du control plane allumée et cherche un kubelet inactif accompagné de `Keys not present` dans le journal de `hypercrypt`. Quand elle en trouve un, elle cherche `supervisor version ... not found in catalog` dans le `wcpsvc.log` du vCenter. Avec cette ligne, la vérification est bloquante et nomme la version manquante. Sans elle, la vérification échoue et renvoie vers `wcpsvc.log`. Aucun identifiant de correction ne lui est associé.

```sh
python3 -I ./holodeck-startup-shutdown supervisor-fix mgmt-a      # diagnostic en lecture seule
```

Un démarrage fait la même vérification une fois les VM du control plane allumées. Quand la clé manque, le démarrage enregistre une erreur pour ce Supervisor, saute l'attente de RUNNING et READY, et poursuit avec les étapes restantes.

## Ce que montre l'exécution

- L'ordre et les méthodes documentés fonctionnent sur un lab Holodeck : l'assistant vSAN Shutdown et Restart Cluster pour le domaine de management, `reboot_helper.py` pour un domaine de workload avec un Supervisor, l'API d'arrêt propre aux runtimes, et le control plane du Supervisor allumé depuis son hôte.
- Sur tout le cycle, seuls les vSphere Pods ont été arrêtés de force, parce qu'ils n'ont pas de système invité.
- Certains comportements du lab demandent un traitement particulier : un runtime qui crée un node pendant son arrêt, des hôtes dont les tâches de mode maintenance restent bloquées après un démarrage, et des VM éteintes sur des segments NSX qui doivent obtenir leur port NSX avant le démarrage du Supervisor. Un Supervisor peut aussi signaler WARNING pendant quelques minutes, le temps que ses pods système redémarrent : la vérification avant l'arrêt recommence donc pendant 10 minutes au plus avant de refuser. L'outil gère chacun de ces cas et l'indique dans les logs.
