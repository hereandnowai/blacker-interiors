# Unit tests with a mocked provider: no Oracle account, no network.
mock_provider "oci" {
  mock_data "oci_identity_availability_domains" {
    defaults = {
      availability_domains = [{ name = "AD-1", id = "ad1", compartment_id = "ocid1.tenancy.oc1..mock" }]
    }
  }
  mock_data "oci_core_images" {
    defaults = {
      images = [{
        id                       = "ocid1.image.oc1..mock"
        agent_features           = []
        base_image_id            = "base"
        billable_size_in_gbs     = "1"
        compartment_id           = "ocid1.compartment.oc1..mock"
        create_image_allowed     = true
        defined_tags             = {}
        display_name             = "Canonical-Ubuntu-24.04-aarch64-mock"
        freeform_tags            = {}
        image_source_details     = []
        instance_id              = "none"
        launch_mode              = "PARAVIRTUALIZED"
        launch_options           = []
        listing_type             = "NONE"
        operating_system         = "Canonical Ubuntu"
        operating_system_version = "24.04"
        size_in_mbs              = "1"
        state                    = "AVAILABLE"
        time_created             = "2026-01-01T00:00:00Z"
      }]
    }
  }
}

variables {
  tenancy_ocid   = "ocid1.tenancy.oc1..mock"
  region         = "test-region-1"
  ssh_public_key = "ssh-ed25519 AAAAmock owner@test"
}

run "only_wireguard_is_open_to_the_internet" {
  command = plan

  assert {
    condition     = length(oci_core_security_list.this.ingress_security_rules) == 1
    error_message = "with no SSH CIDRs there must be exactly one ingress rule"
  }
  assert {
    condition     = one(oci_core_security_list.this.ingress_security_rules).protocol == "17"
    error_message = "the single ingress rule is UDP"
  }
  assert {
    condition     = one(oci_core_security_list.this.ingress_security_rules).udp_options[0].min == 51820 && one(oci_core_security_list.this.ingress_security_rules).udp_options[0].max == 51820
    error_message = "and it opens exactly the WireGuard port"
  }
}

run "ssh_is_opened_only_when_asked_for" {
  command = plan
  variables {
    ssh_allowed_cidrs = ["203.0.113.7/32"]
  }

  assert {
    condition     = length(oci_core_security_list.this.ingress_security_rules) == 2
    error_message = "one temporary SSH rule is added for the given address"
  }
}

run "stays_within_always_free" {
  command = plan

  assert {
    condition     = oci_core_instance.node_b.shape == "VM.Standard.A1.Flex" && oci_core_instance.node_b.shape_config[0].ocpus == 4 && oci_core_instance.node_b.shape_config[0].memory_in_gbs == 24
    error_message = "A1 Flex with at most 4 OCPU and 24 GB"
  }
  assert {
    condition     = var.boot_volume_gb + var.data_volume_gb <= 200
    error_message = "block storage must fit the 200 GB Always Free allowance"
  }
}

run "rejects_more_than_the_free_allowance" {
  command = plan
  variables {
    ocpus = 8
  }
  expect_failures = [var.ocpus]
}

run "rejects_too_little_data_volume" {
  command = plan
  variables {
    data_volume_gb = 10
  }
  expect_failures = [var.data_volume_gb]
}
