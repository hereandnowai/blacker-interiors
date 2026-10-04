# Node B on Oracle Cloud Always Free: one A1 (ARM) instance, one VCN, one inbound UDP port.
# Everything here is within the Always Free allowance; the validations in variables.tf keep it that way.
provider "oci" {
  region = var.region
  # Credentials come from the OCI CLI profile (~/.oci/config) or OCI_* environment variables, never from files in git.
}

locals {
  compartment = coalesce(var.compartment_ocid, var.tenancy_ocid)
  shape       = "VM.Standard.A1.Flex"
}

data "oci_identity_availability_domains" "this" {
  compartment_id = var.tenancy_ocid
}

data "oci_core_images" "ubuntu" {
  compartment_id           = local.compartment
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = local.shape
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

resource "oci_core_vcn" "this" {
  compartment_id = local.compartment
  display_name   = var.name
  cidr_blocks    = [var.vcn_cidr]
  dns_label      = "designos"
}

resource "oci_core_internet_gateway" "this" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = var.name
  enabled        = true
}

resource "oci_core_route_table" "this" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = var.name
  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.this.id
  }
}

# Deny by default. The single public ingress rule is WireGuard; the host firewall (ufw) mirrors it.
resource "oci_core_security_list" "this" {
  compartment_id = local.compartment
  vcn_id         = oci_core_vcn.this.id
  display_name   = var.name

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  ingress_security_rules {
    protocol    = "17" # UDP
    source      = "0.0.0.0/0"
    description = "WireGuard from Node A"
    udp_options {
      min = var.wireguard_port
      max = var.wireguard_port
    }
  }

  dynamic "ingress_security_rules" {
    for_each = var.ssh_allowed_cidrs
    content {
      protocol    = "6" # TCP
      source      = ingress_security_rules.value
      description = "Temporary first-login SSH"
      tcp_options {
        min = 22
        max = 22
      }
    }
  }
}

resource "oci_core_subnet" "this" {
  compartment_id             = local.compartment
  vcn_id                     = oci_core_vcn.this.id
  display_name               = var.name
  cidr_block                 = var.vcn_cidr
  dns_label                  = "nodeb"
  route_table_id             = oci_core_route_table.this.id
  security_list_ids          = [oci_core_security_list.this.id]
  prohibit_public_ip_on_vnic = false
}

resource "oci_core_instance" "node_b" {
  compartment_id      = local.compartment
  availability_domain = data.oci_identity_availability_domains.this.availability_domains[var.availability_domain_index].name
  display_name        = var.name
  shape               = local.shape

  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.memory_gb
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu.images[0].id
    boot_volume_size_in_gbs = var.boot_volume_gb
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.this.id
    assign_public_ip = true
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
  }

  # A1 hosts are often out of capacity; a failed apply costs nothing, so infra/scripts/oracle-a1-retry.sh just retries.
  lifecycle {
    ignore_changes = [source_details[0].source_id] # a newer base image must not replace the node
  }
}

resource "oci_core_volume" "data" {
  compartment_id      = local.compartment
  availability_domain = oci_core_instance.node_b.availability_domain
  display_name        = "${var.name}-data"
  size_in_gbs         = var.data_volume_gb
}

resource "oci_core_volume_attachment" "data" {
  instance_id     = oci_core_instance.node_b.id
  volume_id       = oci_core_volume.data.id
  attachment_type = "paravirtualized"
  device          = "/dev/oracleoci/oraclevdb"
}
