---
title: "Construire un mesh Istio sur deux clusters VKS, étape par étape"
date: 2026-12-14
description: "Deux clusters vSphere Kubernetes Service dans VCF 9.1 réunis en un seul mesh multi-primary avec l'add-on Istio de Broadcom. Neuf étapes avec tous les manifestes : les clusters, une CA racine commune, les valeurs de l'add-on, les gateways east-west, les secrets distants, une application de test, Prometheus, et ce que VCF Operations montre du résultat."
summary: "Neuf étapes pour réunir deux clusters VKS en un seul mesh Istio avec l'add-on de Broadcom : manifestes des clusters, CA racine commune créée avec openssl, valeurs de l'add-on pour le multi-primary sur des réseaux différents, gateways east-west écrites à la main, secrets distants, application de test et Prometheus. VCF Operations liste les deux clusters sans intervention, mais ne détient aucune métrique Istio."
tags: ["VCF 9.1", "VKS", "Istio", "Service Mesh", "Kubernetes", "Prometheus", "VCF Operations", "Multi-cluster", "Runbook"]
categories: ["Runbooks"]
showToc: true
tocOpen: false
images: ["/images/istio-mesh-vks-build-step-by-step/share.jpg"]
params:
  seoDescription: "Runbook : deux clusters VKS dans VCF 9.1 réunis en un mesh Istio avec l'add-on de Broadcom. Manifestes, CA racine, gateways, secrets distants, Prometheus."
---

Neuf étapes construisent le mesh utilisé dans [Ce que fait réellement Istio, montré sur deux clusters VKS](/fr/posts/what-istio-does-two-vks-clusters/), qui explique le rôle de chaque composant et montre les tests de trafic, de sécurité et de métriques réalisés sur ce mesh.

## Ce qui est construit

<figure class="themefig">
<img class="fig-light" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.svg" alt="Le mesh du lab. Deux clusters VKS, mesh-a sur network-a et mesh-b sur network-b. Chacun contient un istiod avec sa propre CA intermédiaire, un pod helloworld avec un sidecar et une gateway east-west sur une VIP de load balancer, 10.200.200.33 et 10.200.200.34. Une CA racine du lab signe les deux CA intermédiaires, chaque istiod lit l&#x27;API de l&#x27;autre cluster sur le port 6443, et le trafic applicatif passe d&#x27;une gateway à l&#x27;autre en TLS mutuel sur le port 15443. Il n&#x27;y a aucune route entre les réseaux de pods." loading="lazy">
<img class="fig-dark" src="/images/what-istio-does-two-vks-clusters/fig-05-lab-topology.fr.dark.svg" alt="Le mesh du lab. Deux clusters VKS, mesh-a sur network-a et mesh-b sur network-b. Chacun contient un istiod avec sa propre CA intermédiaire, un pod helloworld avec un sidecar et une gateway east-west sur une VIP de load balancer, 10.200.200.33 et 10.200.200.34. Une CA racine du lab signe les deux CA intermédiaires, chaque istiod lit l&#x27;API de l&#x27;autre cluster sur le port 6443, et le trafic applicatif passe d&#x27;une gateway à l&#x27;autre en TLS mutuel sur le port 15443. Il n&#x27;y a aucune route entre les réseaux de pods." loading="lazy">
</figure>

| Élément | Valeur |
|---|---|
| Plateforme | VCF 9.1.2, un workload domain, Supervisor en mode réseau VPC |
| Namespace Supervisor | `podinfo-demo-dx643` |
| Clusters | `mesh-a` et `mesh-b`, Kubernetes v1.36.6, Antrea, un node de control plane et un worker chacun |
| Istio | Add-on Broadcom `istio` 1.30.0+vmware.1-vks.1, mode sidecar, Istio CNI |
| Organisation du mesh | Multi-primary sur des réseaux différents : `network-a`, `network-b` |
| ID du mesh et domaine de confiance | `mesh1`, `cluster.local` |
| Gateways east-west | 10.200.200.33 (`mesh-a`), 10.200.200.34 (`mesh-b`), port 15443 |
| Adresses des API Kubernetes | 10.200.200.32 (`mesh-a`), 10.200.200.15 (`mesh-b`) |
| Prometheus | Add-on Broadcom 3.5.3, un serveur par cluster |

Broadcom prend en charge Istio entre clusters en mode sidecar uniquement, sur des réseaux différents, à partir de la version 1.28.2 de l'add-on.

## Le réseau en dessous

Les deux clusters sont dans un seul VPC NSX, `vpc-podinfo-demo-9r65t`, qui appartient au namespace du Supervisor.

<figure class="themefig">
<img class="fig-light" src="/images/istio-mesh-vks-build-step-by-step/fig-12-network-topology.fr.svg" alt="Topologie réseau. Un nuage pour le réseau du lab, qui route le bloc External IP 10.200.200.0/24, est relié par la distributed VLAN connection d-vlan-1 à la Default Transit Gateway, subnet de transit 100.64.0.0/21. En dessous, la gateway du VPC vpc-podinfo-demo-9r65t fait le SNAT de 10.17.17.0/24 vers 10.200.200.4. À côté, sur le Services Subnet 100.64.32.0/24, le load balancer NSX, taille SMALL, one-arm en 100.64.32.3, porte les adresses 10.200.200.15 et .32 à .36. Sous la gateway du VPC, deux switches : le subnet mesh-a 10.17.17.64/27 avec la gateway .65, et le subnet mesh-b 10.17.17.32/27 avec la gateway .33. Chacun relie un node control plane et un node worker. Chaque worker porte un overlay Antrea Geneve pour les pods en 100.96.0.0/11. En bas, l'overlay NSX Geneve entre les hôtes ESXi esx-05a, esx-06a et esx-07a transporte tous les subnets du VPC." loading="lazy">
<img class="fig-dark" src="/images/istio-mesh-vks-build-step-by-step/fig-12-network-topology.fr.dark.svg" alt="Topologie réseau. Un nuage pour le réseau du lab, qui route le bloc External IP 10.200.200.0/24, est relié par la distributed VLAN connection d-vlan-1 à la Default Transit Gateway, subnet de transit 100.64.0.0/21. En dessous, la gateway du VPC vpc-podinfo-demo-9r65t fait le SNAT de 10.17.17.0/24 vers 10.200.200.4. À côté, sur le Services Subnet 100.64.32.0/24, le load balancer NSX, taille SMALL, one-arm en 100.64.32.3, porte les adresses 10.200.200.15 et .32 à .36. Sous la gateway du VPC, deux switches : le subnet mesh-a 10.17.17.64/27 avec la gateway .65, et le subnet mesh-b 10.17.17.32/27 avec la gateway .33. Chacun relie un node control plane et un node worker. Chaque worker porte un overlay Antrea Geneve pour les pods en 100.96.0.0/11. En bas, l'overlay NSX Geneve entre les hôtes ESXi esx-05a, esx-06a et esx-07a transporte tous les subnets du VPC." loading="lazy">
</figure>

| Composant | Adresse ou plage | Rôle |
|---|---|---|
| Default Transit Gateway | subnet de transit 100.64.0.0/21 | Relie le VPC au réseau du lab |
| Gateway du VPC | bloc privé 10.17.17.0/24 | Route les subnets du VPC |
| Règle SNAT | 10.17.17.0/24 vers 10.200.200.4 | Le trafic qui quitte le VPC sort avec une seule adresse |
| Load balancer NSX | 100.64.32.3 sur le Services Subnet 100.64.32.0/24 | Porte toutes les adresses prises dans le bloc External IP, 10.200.200.0/24 |
| Subnets des clusters | 10.17.17.64/27 (`mesh-a`), 10.17.17.32/27 (`mesh-b`) | Un subnet par cluster pour ses nodes |
| Overlay Antrea | pods 100.96.0.0/11 | Réseau de pods, la même plage dans les deux clusters |

Deux overlays sont empilés. Antrea fait du Geneve entre les nodes d'un même cluster et transporte le réseau de pods, jamais routé hors d'un cluster. NSX fait du Geneve entre les hôtes ESXi et transporte les subnets du VPC : un node joint n'importe quel autre node, quel que soit l'hôte qui le porte.

## Avant de commencer

- Un Supervisor avec un namespace capable d'héberger deux petits clusters. Chaque cluster utilise ici un node de control plane `best-effort-small` et un worker `best-effort-medium`.
- Un accès `kubectl` au Supervisor et aux deux clusters.
- Des adresses de load balancer routables entre les deux clusters. Dans un VPC, elles proviennent du bloc External IP.
- `openssl` sur le poste de travail. `istioctl` n'est pas nécessaire : les étapes 5 et 6 créent à la main la gateway east-west et les secrets distants.

Les commandes qui commencent par `kubectl --context sup` s'exécutent sur le Supervisor. Les autres s'exécutent sur le cluster nommé dans le contexte.

## Étape 1 : créer les deux clusters

Les deux clusters portent le label `lab/purpose: istio-mesh`. L'installation de l'add-on, à l'étape 4, sélectionne les clusters par ce label.

```yaml
apiVersion: cluster.x-k8s.io/v1beta2
kind: Cluster
metadata:
  name: mesh-a
  namespace: podinfo-demo-dx643
  labels:
    lab/purpose: istio-mesh
spec:
  clusterNetwork:
    pods:
      cidrBlocks: [100.96.0.0/11]
    services:
      cidrBlocks: [100.64.0.0/13]
    serviceDomain: cluster.local
  topology:
    classRef:
      name: builtin-generic-v3.7.0
      namespace: vmware-system-vks-public
    version: v1.36.6+vmware.2
    controlPlane:
      replicas: 1
      metadata:
        annotations:
          run.tanzu.vmware.com/resolve-os-image: os-name=ubuntu,os-version=24.04
    workers:
      machineDeployments:
      - class: node-pool
        name: np-1
        replicas: 1
        metadata:
          annotations:
            run.tanzu.vmware.com/resolve-os-image: os-name=ubuntu,os-version=24.04
        variables:
          overrides:
          - name: vmClass
            value: best-effort-medium
    variables:
    - name: vmClass
      value: best-effort-small
    - name: storageClass
      value: cluster-wld01-01a-vsan-storage-policy
    - name: kubernetes
      value:
        certificateRotation:
          enabled: true
          renewalDaysBeforeExpiry: 90
    - name: bootstrapAddons
      value:
        cniRef:
          name: antrea
          namespace: vmware-system-vks-public
```

Le manifeste de `mesh-b` ne diffère que par son nom. Les deux clusters utilisent les mêmes plages de pods et de services, ce qui est la valeur par défaut et la raison pour laquelle le mesh a besoin de gateways.

```bash
kubectl --context sup apply -f mesh-a-cluster.yaml -f mesh-b-cluster.yaml
kubectl --context sup -n podinfo-demo-dx643 get cluster
```

Les deux clusters étaient disponibles 29 minutes après l'application des manifestes.

![Capture de terminal des deux clusters en cours de provisionnement sur le Supervisor : mesh-a et mesh-b dans le namespace podinfo-demo-dx643, avec leurs machines de control plane et leurs workers.](/images/istio-mesh-vks-build-step-by-step/shot-clusters-provisioning.png)

Le vSphere Client affiche les deux clusters sous le namespace du Supervisor dès que leurs resource pools existent.

![vSphere Client, vue Hosts and Clusters. Sous le namespace podinfo-demo-dx643, mesh-a et mesh-b apparaissent à côté de deux clusters plus anciens. Le Summary de mesh-a porte la mention Consumer Managed et compte 2 machines virtuelles sur 2 sous tension.](/images/istio-mesh-vks-build-step-by-step/shot-vsphere-client-clusters.png)

> **Côté réseau.** Chaque cluster reçoit son propre subnet /27 dans le VPC, et son API Kubernetes est publiée sur le load balancer NSX : 10.200.200.32 port 6443 renvoie vers le node control plane de `mesh-a`, 10.17.17.66, et 10.200.200.15 vers celui de `mesh-b`, 10.17.17.34.

## Étape 2 : créer une CA racine commune

Une CA racine signe une CA intermédiaire par cluster, afin que les certificats des workloads des deux clusters remontent à la même racine.

```bash
# root CA, 10 years
openssl genrsa -out root-key.pem 4096
openssl req -x509 -new -key root-key.pem -sha256 -days 3650 \
  -subj "/O=Holodeck Lab/CN=Istio Mesh Root CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign" -out root-cert.pem

# intermediate CA for mesh-a, 5 years (repeat with mesh-b)
mkdir mesh-a
cat > mesh-a/ext.cnf <<'EOF'
basicConstraints=critical,CA:true,pathlen:0
keyUsage=critical,digitalSignature,nonRepudiation,keyEncipherment,keyCertSign
subjectAltName=URI:spiffe://cluster.local/ns/istio-system/sa/citadel
EOF
openssl genrsa -out mesh-a/ca-key.pem 4096
openssl req -new -key mesh-a/ca-key.pem \
  -subj "/O=Holodeck Lab/CN=Istio Intermediate CA mesh-a/L=mesh-a" -out mesh-a/ca.csr
openssl x509 -req -in mesh-a/ca.csr -CA root-cert.pem -CAkey root-key.pem \
  -CAcreateserial -sha256 -days 1825 -extfile mesh-a/ext.cnf -out mesh-a/ca-cert.pem
cat mesh-a/ca-cert.pem root-cert.pem > mesh-a/cert-chain.pem
cp root-cert.pem mesh-a/
```

Chaque dossier de cluster contient alors les quatre fichiers attendus par Istio : `ca-cert.pem`, `ca-key.pem`, `root-cert.pem` et `cert-chain.pem`. La clé de la racine reste sur le poste de travail.

![Capture de terminal. openssl verify confirme que les certificats intermédiaires de mesh-a et de mesh-b sont tous deux signés par la racine. Chaque certificat intermédiaire a pour émetteur Istio Mesh Root CA, CA à TRUE et une longueur de chemin de 0.](/images/istio-mesh-vks-build-step-by-step/shot-shared-root-ca.png)

## Étape 3 : préparer istio-system dans chaque cluster

Le namespace, son label de réseau et le Secret de la CA doivent exister avant que l'add-on ne démarre `istiod`. Si `istiod` démarre sans le Secret `cacerts`, il crée sa propre racine autosignée et les deux clusters ne se font pas confiance.

```bash
kubectl --context mesh-a create namespace istio-system
kubectl --context mesh-a label namespace istio-system \
  topology.istio.io/network=network-a pod-security.kubernetes.io/enforce=privileged
kubectl --context mesh-a -n istio-system create secret generic cacerts \
  --from-file=mesh-a/ca-cert.pem --from-file=mesh-a/ca-key.pem \
  --from-file=mesh-a/root-cert.pem --from-file=mesh-a/cert-chain.pem
```

Les trois mêmes commandes s'exécutent sur `mesh-b` avec `network-b` et le dossier `mesh-b`.

![Capture de terminal sur mesh-a : le namespace istio-system porte les labels pod-security.kubernetes.io/enforce=privileged et topology.istio.io/network=network-a, et le Secret cacerts contient quatre éléments de données.](/images/istio-mesh-vks-build-step-by-step/shot-istio-system-prep.png)

## Étape 4 : installer l'add-on Istio

L'add-on s'installe depuis le Supervisor avec deux types d'objets. Un `AddonConfig` contient les valeurs pour un cluster. Un `AddonInstall` indique quelle version de l'add-on va sur quels clusters.

```yaml
apiVersion: addons.kubernetes.vmware.com/v1alpha1
kind: AddonConfig
metadata:
  name: mesh-a-istio
  namespace: podinfo-demo-dx643
spec:
  clusterName: mesh-a
  addonConfigDefinitionRef:
    name: istio.kubernetes.vmware.com.1.30.0---vmware.1-vks.1
    namespace: vmware-system-vks-public
  values:
    istio:
      enableStrictMTLS: true
      istioCNI:
        enabled: true
      pilot:
        replicas: 1
        resources:
          requests:
            cpu: 250m
            memory: 1024Mi
      meshConfig:
        meshID: mesh1
        trustDomain: cluster.local
        network: network-a
        multiCluster:
          enabled: true
          clusterProfile: primary
          clusterName: mesh-a
```

L'`AddonConfig` de `mesh-b` change le nom de l'objet, `clusterName` (deux fois) et `network`. L'ID du mesh et le domaine de confiance sont identiques dans les deux.

Les deux noms de version diffèrent volontairement : l'`AddonConfigDefinition` s'écrit avec trois tirets (`1.30.0---vmware.1-vks.1`) et la version de l'add-on avec un seul (`1.30.0-vmware.1-vks.1`). `kubectl --context sup -n vmware-system-vks-public get addonconfigdefinition,addonrelease` affiche les deux.

| Valeur | Ce qu'elle définit |
|---|---|
| `enableStrictMTLS` | Les sidecars refusent le trafic en clair |
| `istioCNI.enabled` | Le plugin Istio CNI redirige le trafic du pod vers le sidecar, et les pods n'ont donc pas besoin d'un conteneur d'initialisation privilégié |
| `meshConfig.network` | Le nom de réseau de ce cluster. Il doit correspondre au label posé sur `istio-system` |
| `multiCluster.clusterProfile: primary` | Ce cluster exécute son propre `istiod` |
| `multiCluster.clusterName` | Le nom sous lequel l'autre cluster connaît celui-ci |

```yaml
apiVersion: addons.kubernetes.vmware.com/v1alpha1
kind: AddonInstall
metadata:
  name: istio-mesh
  namespace: podinfo-demo-dx643
spec:
  addonRef:
    name: istio
    namespace: vmware-system-vks-public
  addonConfigNameTemplate: "{{.cluster.name}}-istio"
  crossNamespaceSelection: Blocked
  stopMatchingBehavior: Retain
  clusters:
  - selector:
      matchLabels:
        lab/purpose: istio-mesh
  releaseFilter:
    ref:
      name: istio.kubernetes.vmware.com.1.30.0-vmware.1-vks.1
      namespace: vmware-system-vks-public
```

```bash
kubectl --context sup apply -f mesh-a-istio-config.yaml -f mesh-b-istio-config.yaml -f istio-addoninstall.yaml
kubectl --context mesh-a -n vmware-system-tkg get pkgi mesh-a-istio
```

### Arrêt de l'installation : aucune version de package trouvée

L'installation du package a échoué dans les deux clusters avec « Expected to find at least one version ». Les clusters récupèrent les packages d'add-on dans le dépôt de packages `vks-addons-3.7.0-20260618`, et dans ce Supervisor ce dépôt pointe vers le Supervisor Service Harbor, qui était arrêté.

Le correctif retenu ici est un second `PackageRepository` dans chaque cluster, qui pointe vers le registre public de Broadcom :

```yaml
apiVersion: packaging.carvel.dev/v1alpha1
kind: PackageRepository
metadata:
  name: vks-addons-public
  namespace: vmware-system-tkg
spec:
  fetch:
    imgpkgBundle:
      image: projects.packages.broadcom.com/vsphere/supervisor/vks-standard-packages/3.7.0-20260618/vks-addons:3.7.0-20260618
```

Il s'est réconcilié en 20 secondes et a proposé Istio 1.28.7 et 1.30.0. L'add-on s'est ensuite installé en deux à quatre minutes par cluster. Un Supervisor dont le service Harbor est sain n'a pas besoin de cette étape, et sur un site sans accès à Internet, il faut réparer Harbor.

![Capture de terminal sur mesh-a après l'installation. L'installation du package mesh-a-istio affiche la version 1.30.0+vmware.1-vks.1 et Reconcile succeeded. Quatre pods s'exécutent dans istio-system : deux istio-cni-node, un istio-support et un istiod. Le log d'istiod indique qu'il utilise le certificat racine de etc/cacerts et montre la CA intermédiaire de mesh-a émise par Istio Mesh Root CA. L'ID du mesh est mesh1 et le domaine de confiance est cluster.local.](/images/istio-mesh-vks-build-step-by-step/shot-istio-addon-installed.png)

Le log d'`istiod` doit contenir « Use root cert from etc/cacerts ». Cette ligne confirme que le Secret `cacerts` existait au démarrage d'`istiod`.

## Étape 5 : ajouter une gateway east-west dans chaque cluster

L'add-on installe `istiod` et le plugin CNI, sans gateway. La gateway east-west se compose d'un déploiement Envoy qui utilise le modèle d'injection `gateway` d'Istio, d'un Service de type `LoadBalancer` et d'un objet `Gateway` qui laisse passer le TLS mutuel sur le port 15443.

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: istio-eastwestgateway
  namespace: istio-system
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: istio-eastwestgateway
  namespace: istio-system
  labels: {app: istio-eastwestgateway, istio: eastwestgateway, topology.istio.io/network: network-a}
spec:
  replicas: 1
  selector:
    matchLabels: {app: istio-eastwestgateway, istio: eastwestgateway}
  template:
    metadata:
      annotations:
        inject.istio.io/templates: gateway
      labels:
        app: istio-eastwestgateway
        istio: eastwestgateway
        topology.istio.io/network: network-a
        sidecar.istio.io/inject: "true"
    spec:
      serviceAccountName: istio-eastwestgateway
      securityContext:
        sysctls:
        - {name: net.ipv4.ip_unprivileged_port_start, value: "0"}
      containers:
      - name: istio-proxy
        image: auto
        env:
        - {name: ISTIO_META_REQUESTED_NETWORK_VIEW, value: network-a}
        - {name: ISTIO_META_ROUTER_MODE, value: sni-dnat}
        resources:
          requests: {cpu: 100m, memory: 128Mi}
          limits: {cpu: "1", memory: 512Mi}
---
apiVersion: v1
kind: Service
metadata:
  name: istio-eastwestgateway
  namespace: istio-system
  labels: {app: istio-eastwestgateway, istio: eastwestgateway, topology.istio.io/network: network-a}
spec:
  type: LoadBalancer
  selector: {app: istio-eastwestgateway, istio: eastwestgateway}
  ports:
  - {name: status-port, port: 15021, targetPort: 15021}
  - {name: tls, port: 15443, targetPort: 15443}
  - {name: tls-istiod, port: 15012, targetPort: 15012}
  - {name: tls-webhook, port: 15017, targetPort: 15017}
---
apiVersion: networking.istio.io/v1
kind: Gateway
metadata:
  name: cross-network-gateway
  namespace: istio-system
spec:
  selector:
    istio: eastwestgateway
  servers:
  - port: {number: 15443, name: tls, protocol: TLS}
    tls: {mode: AUTO_PASSTHROUGH}
    hosts: ["*.local"]
```

Pour `mesh-b`, `network-a` devient `network-b` à quatre endroits. Appliquer le manifeste dans chaque cluster.

- `ISTIO_META_ROUTER_MODE: sni-dnat` fait router la gateway d'après le nom du service présent dans la négociation TLS.
- `AUTO_PASSTHROUGH` transmet le flux chiffré sans terminer le TLS, et les deux sidecars continuent donc de s'authentifier mutuellement.
- Le label `topology.istio.io/network` indique à `istiod` quel réseau cette gateway dessert.

![Capture de terminal. Dans mesh-a, le Service istio-eastwestgateway est de type LoadBalancer avec l'adresse externe 10.200.200.33 et les ports 15021, 15443, 15012 et 15017. Dans mesh-b, le même Service a l'adresse externe 10.200.200.34. La Gateway cross-network-gateway existe dans les deux clusters.](/images/istio-mesh-vks-build-step-by-step/shot-eastwest-gateway.png)

### Côté réseau : comment le load balancer est créé

Rien n'est configuré à la main dans NSX. Le Service `LoadBalancer` déclenche une chaîne de trois contrôleurs.

<figure class="themefig">
<img class="fig-light" src="/images/istio-mesh-vks-build-step-by-step/fig-13-load-balancer.fr.svg" alt="Schéma en deux parties. Création, une fois par Service : un Service de type LoadBalancer dans le cluster est vu par le cloud provider, qui crée un VirtualMachineService sur le Supervisor avec le node et le node port comme endpoints ; NSX prend une adresse dans le bloc External IP et crée un virtual server et un pool par port ; l'adresse revient comme IP externe du Service. Chaque connexion : le sidecar appelant de mesh-a, la gateway du VPC, le virtual server 10.200.200.34 port 15443 en L4 TCP avec round robin, puis, avec SNAT auto map, le node worker de mesh-b 10.17.17.35 port 31628, qui voit la source 100.64.32.3, puis le pod de la gateway east-west 100.96.1.7 port 15443." loading="lazy">
<img class="fig-dark" src="/images/istio-mesh-vks-build-step-by-step/fig-13-load-balancer.fr.dark.svg" alt="Schéma en deux parties. Création, une fois par Service : un Service de type LoadBalancer dans le cluster est vu par le cloud provider, qui crée un VirtualMachineService sur le Supervisor avec le node et le node port comme endpoints ; NSX prend une adresse dans le bloc External IP et crée un virtual server et un pool par port ; l'adresse revient comme IP externe du Service. Chaque connexion : le sidecar appelant de mesh-a, la gateway du VPC, le virtual server 10.200.200.34 port 15443 en L4 TCP avec round robin, puis, avec SNAT auto map, le node worker de mesh-b 10.17.17.35 port 31628, qui voit la source 100.64.32.3, puis le pod de la gateway east-west 100.96.1.7 port 15443." loading="lazy">
</figure>

1. Dans le cluster, le cloud provider (`guest-cluster-cloud-provider`, namespace `vmware-system-cloud-provider`) voit le Service et crée un `VirtualMachineService` dans le namespace du Supervisor, nommé d'après le cluster : `mesh-b-9fcc008200932b2d1aa55`.
2. Sur le Supervisor, cet objet devient un Service de type `LoadBalancer` dont les endpoints sont les nodes worker du cluster et les node ports du Service.
3. NSX prend la prochaine adresse libre du bloc External IP, ici 10.200.200.34, et crée un virtual server et un pool pour chaque port du Service sur le load balancer du VPC.

L'adresse apparaît ensuite comme IP externe du Service dans le cluster. Voici ce que NSX contient pour la gateway east-west de `mesh-b` :

| Virtual server | Adresse : port | Membre du pool |
|---|---|---|
| `mesh-b-9fcc…_15443_TCP` | 10.200.200.34 : 15443 | 10.17.17.35 : 31628 |
| `mesh-b-9fcc…_15012_TCP` | 10.200.200.34 : 15012 | 10.17.17.35 : 30938 |
| `mesh-b-9fcc…_15017_TCP` | 10.200.200.34 : 15017 | 10.17.17.35 : 30686 |
| `mesh-b-9fcc…_15021_TCP` | 10.200.200.34 : 15021 | 10.17.17.35 : 32189 |

Chaque pool utilise round robin et SNAT auto map : le load balancer remplace l'adresse source d'une connexion par la sienne, 100.64.32.3, et le node répond donc par lui. Il travaille en couche 4 : la session TLS mutuel du mesh le traverse sans modification.

La partie Supervisor de la chaîne se vérifie avec :

```bash
kubectl --context sup -n podinfo-demo-dx643 get virtualmachineservice
kubectl --context sup -n podinfo-demo-dx643 get endpoints mesh-b-9fcc008200932b2d1aa55
```

## Étape 6 : laisser chaque istiod lire l'autre cluster

Chaque `istiod` a besoin d'un accès en lecture à l'API Kubernetes de l'autre cluster pour connaître ses services. Cet accès est un kubeconfig stocké dans un Secret qui porte le label `istio/multiCluster: "true"`. L'add-on crée déjà le compte de service `istio-reader-service-account` à cet effet.

Le Secret pour `mesh-b`, appliqué dans `mesh-a`, a la forme suivante :

```yaml
apiVersion: v1
kind: Secret
metadata:
  name: istio-remote-secret-mesh-b
  namespace: istio-system
  labels:
    istio/multiCluster: "true"
  annotations:
    networking.istio.io/cluster: mesh-b
stringData:
  mesh-b: |
    apiVersion: v1
    kind: Config
    clusters:
    - name: mesh-b
      cluster:
        server: https://10.200.200.15:6443
        certificate-authority-data: <CA of the mesh-b API, base64>
    users:
    - name: mesh-b
      user:
        token: <token of istio-reader-service-account in mesh-b>
    contexts:
    - name: mesh-b
      context: {cluster: mesh-b, user: mesh-b}
    current-context: mesh-b
```

L'adresse `server` est l'adresse de load balancer de l'API du cluster, vers laquelle l'autre cluster dispose d'une route. La clé sous `stringData` et l'annotation portent toutes deux le nom de cluster défini dans `multiCluster.clusterName` à l'étape 4.

Le Secret miroir, `istio-remote-secret-mesh-a` avec le serveur `https://10.200.200.32:6443`, va dans `mesh-b`.

Le token et la CA de l'API de `mesh-b` viennent du Secret `istio-reader-service-account-token`, dans `istio-system` de `mesh-b` :

```bash
# values for the Secret that goes into mesh-a
TOKEN=$(kubectl --context mesh-b -n istio-system get secret istio-reader-service-account-token \
  -o jsonpath='{.data.token}' | base64 -d)
CA=$(kubectl --context mesh-b -n istio-system get secret istio-reader-service-account-token \
  -o jsonpath='{.data.ca\.crt}')
```

![Capture de terminal sur mesh-a. Un Secret nommé istio-remote-secret-mesh-b porte le label istio/multiCluster=true. Le log d'istiod signale un cluster distant et "Created mesh watcher for remote cluster mesh-b".](/images/istio-mesh-vks-build-step-by-step/shot-remote-cluster-discovered.png)

> **Côté réseau.** La découverte a besoin d'une adresse par cluster, l'adresse d'API publiée à l'étape 1, et d'aucune route vers les pods de l'autre cluster.

## Étape 7 : déployer une application de test

Le label de namespace `istio-injection=enabled` ajoute le sidecar. `mesh-a` reçoit `helloworld-v1`, `mesh-b` reçoit `helloworld-v2`, et les deux reçoivent le même Service et un pod `curl`. Le manifeste ci-dessous est celui de `mesh-a`. Pour `mesh-b`, le Deployment s'appelle `helloworld-v2`, ses labels indiquent `version: v2` et son image est `docker.io/istio/examples-helloworld-v2:1.0`.

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: sample
  labels: {istio-injection: enabled, pod-security.kubernetes.io/enforce: baseline}
---
apiVersion: v1
kind: Service
metadata:
  name: helloworld
  namespace: sample
  labels: {app: helloworld, service: helloworld}
spec:
  ports:
  - {port: 5000, name: http}
  selector: {app: helloworld}
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: helloworld-v1
  namespace: sample
  labels: {app: helloworld, version: v1}
spec:
  replicas: 1
  selector:
    matchLabels: {app: helloworld, version: v1}
  template:
    metadata:
      labels: {app: helloworld, version: v1}
    spec:
      containers:
      - name: helloworld
        image: docker.io/istio/examples-helloworld-v1:1.0
        resources:
          requests: {cpu: 50m, memory: 64Mi}
        ports:
        - containerPort: 5000
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: curl
  namespace: sample
  labels: {app: curl}
spec:
  replicas: 1
  selector:
    matchLabels: {app: curl}
  template:
    metadata:
      labels: {app: curl}
    spec:
      terminationGracePeriodSeconds: 0
      containers:
      - name: curl
        image: docker.io/curlimages/curl:8.11.1
        command: ["/bin/sleep", "infinity"]
        resources:
          requests: {cpu: 10m, memory: 16Mi}
```

Envoyer dix appels depuis `mesh-a`, puis recommencer avec `--context mesh-b`. Les deux versions doivent répondre dans chaque cluster :

```bash
for i in $(seq 10); do
  kubectl --context mesh-a -n sample exec deploy/curl -c curl -- curl -s helloworld.sample:5000/hello
done
kubectl --context mesh-a -n sample exec deploy/curl -c istio-proxy -- \
  pilot-agent request GET clusters | grep helloworld | grep health_flags
```

La seconde commande liste les endpoints que détient le sidecar : le pod local, et l'adresse de la gateway de l'autre cluster à la place du pod distant.

![Capture de terminal. Dix appels depuis le pod curl de mesh-a renvoient un mélange de "Hello version: v1" et de "Hello version: v2". La liste des endpoints Envoy pour helloworld montre deux cibles saines : le pod local 100.96.1.8:5000 et la gateway east-west de mesh-b, 10.200.200.34:15443.](/images/istio-mesh-vks-build-step-by-step/shot-cross-cluster-traffic.png)

### Côté réseau : un appel entre les clusters

Un appel de `mesh-a` vers `mesh-b` n'utilise que des adresses routables entre les clusters. La seconde partie du schéma du load balancer, à l'étape 5, montre le même chemin.

1. Le sidecar du pod appelant ouvre le TLS mutuel vers l'adresse de la gateway east-west de `mesh-b`, 10.200.200.34 sur le port 15443.
2. Antrea sort le paquet du node avec l'adresse du node, 10.17.17.67, vers la gateway du subnet, 10.17.17.65.
3. La gateway du VPC le remet au load balancer NSX, qui le transmet au node worker de `mesh-b`, 10.17.17.35, sur le node port 31628, avec 100.64.32.3 comme source.
4. Le node le livre au pod de la gateway, 100.96.1.7, qui l'envoie à `helloworld-v2` à l'intérieur du cluster.

Le pod de la gateway east-west a la même adresse, 100.96.1.7, dans les deux clusters : les adresses de pods ne peuvent donc pas servir entre eux.

## Étape 8 : activer Prometheus

VCF Operations avait déjà installé l'add-on Prometheus de Broadcom dans les deux clusters, avec les exporters seulement et sans serveur Prometheus. Un `AddonConfig` par cluster active le serveur :

```yaml
apiVersion: addons.kubernetes.vmware.com/v1alpha1
kind: AddonConfig
metadata:
  name: mesh-a-prometheus
  namespace: podinfo-demo-dx643
spec:
  clusterName: mesh-a
  addonConfigDefinitionRef:
    name: prometheus.kubernetes.vmware.com.3.5.3---vmware.1-vks.1
    namespace: vmware-system-vks-public
  values:
    deploycomponents:
      alertmanager: false
      pushgateway: false
      prometheus: true
      kube-state-metrics: true
      node-exporter: true
    prometheus:
      pvc:
        storage: 10Gi
        storageClassName: cluster-wld01-01a-vsan-storage-policy
      service:
        type: LoadBalancer
```

Le serveur a démarré quatre minutes plus tard sur une adresse de load balancer, 10.200.200.36 pour `mesh-a` et 10.200.200.35 pour `mesh-b`. Son job par défaut `kubernetes-pods` trouve chaque sidecar, `istiod` et la gateway east-west grâce à leurs annotations `prometheus.io`. Aucune configuration de collecte n'est nécessaire. Les graphiques tirés de ces serveurs se trouvent dans [l'article explicatif](/fr/posts/what-istio-does-two-vks-clusters/).

> **Côté réseau.** L'adresse de Prometheus est créée comme celle de la gateway : 10.200.200.36 port 80 renvoie vers le node worker de `mesh-a`, 10.17.17.67, sur le node port 31454.

Les graphiques ont besoin de trafic. Un petit Deployment dans `sample`, appliqué dans les deux clusters, appelle `helloworld` environ une fois par seconde :

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: loadgen
  namespace: sample
  labels: {app: loadgen}
spec:
  replicas: 1
  selector: {matchLabels: {app: loadgen}}
  template:
    metadata:
      labels: {app: loadgen, version: v1}
    spec:
      containers:
      - name: loadgen
        image: docker.io/curlimages/curl:8.11.1
        command: ["/bin/sh","-c","while true; do curl -s -o /dev/null -m 3 http://helloworld:5000/hello; sleep 0.5; done"]
        resources: {requests: {cpu: 10m, memory: 16Mi}, limits: {cpu: 100m, memory: 64Mi}}
        securityContext: {allowPrivilegeEscalation: false, runAsNonRoot: true, runAsUser: 100, capabilities: {drop: [ALL]}, seccompProfile: {type: RuntimeDefault}}
```

## Étape 9 : ce que montre VCF Operations

VCF Operations prend en compte les deux clusters sans aucune action. Par son intégration Supervisor, il liste chacun d'eux comme un objet cluster VKS, sous son namespace Supervisor et son Supervisor, et le relie à ses deux VM de node, à son pool de ressources et à son datastore.

| Dans VCF Operations | Source | État dans ce lab |
|---|---|---|
| Objet cluster avec santé, alertes et relations vers le namespace, le Supervisor, les VM de node et le datastore | Intégration Supervisor | Présent pour `mesh-a` et `mesh-b` |
| Métriques des VM de node : CPU, mémoire, disque, réseau | Intégration vCenter | Présentes |
| Résumé du cluster : nombre de nodes, de namespaces, de pods, de déploiements et de conteneurs, capacité CPU et mémoire, nodes hors service, kubelets hors service | Un agent Telegraf que VCF Operations déploie dans le cluster, dans `tanzu-system-telegraf` | Les métriques existent et valent zéro |
| Débit de requêtes, codes d'erreur, latence, TLS mutuel, identité de l'appelant | Non collecté | Uniquement dans Prometheus |

Le résumé du cluster vaut zéro pour les deux clusters du mesh : l'agent Telegraf envoie ses métriques à une adresse du Supervisor, `supervisor-management-proxy` sur le port 10093, et chaque envoi expire depuis l'intérieur de ces clusters. D'autres clusters VKS du même Supervisor remontent des décomptes réels. La cause n'est pas encore trouvée.

![VCF Operations, Inventory, VKS Cluster mesh-a, onglet Summary. Les tuiles d'usage CPU et Memory affichent un point d'interrogation, les nombres de DaemonSets, de Deployments et de Pods valent 0, et les graphiques CPU, Memory et Storage indiquent No data to display.](/images/istio-mesh-vks-build-step-by-step/shot-ops-mesh-a.png)

La page d'`overlay-public`, un autre cluster du même Supervisor, a ses décomptes renseignés. Son arbre d'inventaire liste aussi des nodes, des namespaces, des DaemonSets et des Deployments Kubernetes sous le cluster, des types d'objets qui n'existent pas pour les deux clusters du mesh.

![VCF Operations, Inventory, VKS Cluster overlay-public, onglet Summary. Le cluster compte 6 DaemonSets et 16 Deployments, et l'arbre d'inventaire à gauche liste des objets Kubernetes DaemonSet, Kubernetes Node, Kubernetes Namespace et Kubernetes Deployment.](/images/istio-mesh-vks-build-step-by-step/shot-ops-overlay-public.png)

## Pièges rencontrés pendant la mise en place

| Symptôme | Cause | Correctif |
|---|---|---|
| L'installation de l'add-on échoue avec « Expected to find at least one version » | Le dépôt de packages du cluster pointe vers un Supervisor Service Harbor qui est arrêté | Réparer Harbor, ou ajouter un `PackageRepository` sur le registre public de Broadcom |
| Les deux clusters ne se font pas confiance | `istiod` a démarré avant l'existence du Secret `cacerts` et a créé sa propre racine | Créer `istio-system`, son label et `cacerts` avant l'installation de l'add-on |
| Un sidecar ne liste que des endpoints locaux | Le secret distant est absent, ou sa clé ne correspond pas à `multiCluster.clusterName` | Vérifier le label du Secret, l'annotation et le nom de la clé |
| Les appels vers l'autre cluster expirent | Le port 15443 de l'autre gateway n'est pas joignable | Vérifier l'adresse de load balancer et toute règle de firewall entre les adresses des deux gateways |
| Les décomptes du cluster valent zéro dans VCF Operations | L'agent Telegraf ne peut pas joindre le Supervisor sur le port 10093 | Ouvert dans ce lab |

## Sources

- [Install multi-primary on different networks](https://istio.io/latest/docs/setup/install/multicluster/multi-primary_multi-network/)
- [Plug in CA certificates](https://istio.io/latest/docs/tasks/security/cert-management/plugin-ca-cert/)
- [Configure Istio multi-clusters on VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-0/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/installing-standard-packages-on-tkg-cluster-using-tkr-for-vsphere-8-x/installaing-and-using-istio/using-istio/configure-istio-multi-clusters.html)
- [Istio Package Reference for VKS](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vsphere-supervisor-services-and-standalone-components/latest/managing-vsphere-kuberenetes-service-clusters-and-workloads/installing-standard-packages-on-tkg-service-clusters/standard-package-reference/istio-package-reference.html)
- [VKS Add-ons release notes 9.1](https://techdocs.broadcom.com/us/en/vmware-cis/vcf/vcf-service-administration-and-development/9-1/release-notes/vks-addons-release-notes.html)
