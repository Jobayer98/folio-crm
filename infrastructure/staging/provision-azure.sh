#!/usr/bin/env bash
# Creates the staging VM on Azure (D48). Run by the owner, once, from a machine with the Azure CLI signed in
# (az login). Creates billable resources on the owner's subscription; nothing here runs automatically.
#   ADMIN_CIDR=<your public IPv4>/32 SSH_KEY=~/.ssh/id_ed25519.pub bash provision-azure.sh
# Then point the DNS A record of staging-f.jocode.live at the printed public IP.
set -euo pipefail
cd "$(dirname "$0")"
: "${ADMIN_CIDR:?set ADMIN_CIDR to the public address allowed to use SSH, for example 203.0.113.7/32}"
SSH_KEY=${SSH_KEY:-$HOME/.ssh/id_ed25519.pub}
RG=${RG:-folio-staging}
LOCATION=${LOCATION:-southeastasia}
VM=${VM:-folio-staging}
SIZE=${SIZE:-Standard_B2ats_v2}
ADMIN_USER=${ADMIN_USER:-folio}

az group create --name "$RG" --location "$LOCATION" --output none
az vm create \
  --resource-group "$RG" --name "$VM" --size "$SIZE" \
  --image Canonical:ubuntu-24_04-lts:server:latest \
  --admin-username "$ADMIN_USER" --ssh-key-values "$SSH_KEY" --authentication-type ssh \
  --public-ip-sku Standard --nsg-rule NONE --os-disk-size-gb 30 \
  --custom-data cloud-init.yaml --output none
NSG="${VM}NSG"
# Only 22 (from the owner's address), 80 and 443 are open (deployment §2).
az network nsg rule create -g "$RG" --nsg-name "$NSG" -n ssh-owner --priority 100 \
  --source-address-prefixes "$ADMIN_CIDR" --destination-port-ranges 22 --protocol Tcp --access Allow --output none
az network nsg rule create -g "$RG" --nsg-name "$NSG" -n web --priority 110 \
  --destination-port-ranges 80 443 --protocol '*' --access Allow --output none
ip=$(az vm show -d -g "$RG" -n "$VM" --query publicIps -o tsv)
echo "VM ready at $ip. Create the DNS A record: staging-f.jocode.live -> $ip"
echo "Then follow infrastructure/staging/README.md from step 3."
