//! Domain enums shared by the store, the index, and the IPC layer. Each maps to a TEXT column.

use serde::{Deserialize, Serialize};
use specta::Type;

macro_rules! text_enum {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { $($variant),+ }

        impl $name {
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            pub fn as_str(self) -> &'static str {
                match self { $($name::$variant => $text),+ }
            }

            pub fn parse(s: &str) -> Option<Self> {
                match s { $($text => Some($name::$variant),)+ _ => None }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

text_enum!(
    /// Whether a root's drive or share is reachable.
    RootStatus { Online => "online", Offline => "offline" }
);

text_enum!(
    /// How a root is watched.
    WatchMode { Events => "events", Polling => "polling", Paused => "paused" }
);

text_enum!(
    /// Status of one physical file.
    FileStatus {
        Ok => "ok",
        Missing => "missing",
        CloudOnly => "cloud_only",
        Unsupported => "unsupported",
        Error => "error",
        Pending => "pending",
    }
);

text_enum!(
    /// A building's status.
    ProjectStatus {
        Built => "built",
        Unbuilt => "unbuilt",
        Competition => "competition",
        UnderConstruction => "under_construction",
        Demolished => "demolished",
        Renovated => "renovated",
    }
);

text_enum!(
    /// A person's role on a building.
    CreditRole {
        Architect => "architect",
        DesignArchitect => "design_architect",
        AssociateArchitect => "associate_architect",
        ProjectArchitect => "project_architect",
        LandscapeArchitect => "landscape_architect",
        InteriorDesigner => "interior_designer",
        StructuralEngineer => "structural_engineer",
        ServicesEngineer => "services_engineer",
        FacadeEngineer => "facade_engineer",
        LightingDesigner => "lighting_designer",
        Contractor => "contractor",
        Client => "client",
        Collaborator => "collaborator",
        Other => "other",
    }
);

impl CreditRole {
    /// Roles that make someone show up under ARCHITECTS.
    pub fn is_architect(self) -> bool {
        matches!(
            self,
            Self::Architect | Self::DesignArchitect | Self::AssociateArchitect
        )
    }
}

text_enum!(
    /// A person's role on an image.
    AssetCreditRole {
        Photographer => "photographer",
        DrawingAuthor => "drawing_author",
        Source => "source",
    }
);

text_enum!(
    PersonKind { Person => "person", Firm => "firm" }
);

text_enum!(
    Profession { Architect => "architect", Photographer => "photographer" }
);

text_enum!(
    /// What a facet's tags can be applied to.
    AppliesTo { Asset => "asset", Region => "region", Project => "project", Any => "any" }
);

text_enum!(
    /// Where an asset tag came from.
    TagSource { Manual => "manual", FolderRule => "folder_rule", XmpImport => "xmp_import" }
);

text_enum!(
    RegionShape { Rect => "rect", Polygon => "polygon" }
);

text_enum!(
    CollectionKind { Manual => "manual", Smart => "smart" }
);

text_enum!(
    ExclusionReason { RemovedByUser => "removed_by_user", Rule => "rule" }
);

text_enum!(
    CacheKind { Thumb => "thumb", Preview => "preview", Crop => "crop" }
);

text_enum!(
    JobKind {
        Scan => "scan",
        Thumbnails => "thumbnails",
        Hashes => "hashes",
        Relink => "relink",
        Rebuild => "rebuild",
    }
);

text_enum!(
    JobStatus {
        Queued => "queued",
        Running => "running",
        Paused => "paused",
        Done => "done",
        Failed => "failed",
        Cancelled => "cancelled",
    }
);

/// Orientation class of an image, from its oriented width and height.
pub fn orientation_class(width: u32, height: u32) -> crate::query::Orientation {
    use crate::query::Orientation;
    if width == 0 || height == 0 {
        return Orientation::Landscape;
    }
    let ar = width as f64 / height as f64;
    if ar >= 2.0 {
        Orientation::Panorama
    } else if (ar - 1.0).abs() <= 0.05 {
        Orientation::Square
    } else if ar > 1.0 {
        Orientation::Landscape
    } else {
        Orientation::Portrait
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::Orientation;

    #[test]
    fn text_round_trip() {
        for s in FileStatus::ALL {
            assert_eq!(FileStatus::parse(s.as_str()), Some(*s));
        }
        assert_eq!(
            ProjectStatus::parse("under_construction"),
            Some(ProjectStatus::UnderConstruction)
        );
        assert_eq!(ProjectStatus::parse("nope"), None);
    }

    #[test]
    fn orientation_classes() {
        assert_eq!(orientation_class(4000, 1000), Orientation::Panorama);
        assert_eq!(orientation_class(1000, 1000), Orientation::Square);
        assert_eq!(orientation_class(1020, 1000), Orientation::Square);
        assert_eq!(orientation_class(1500, 1000), Orientation::Landscape);
        assert_eq!(orientation_class(1000, 1500), Orientation::Portrait);
    }
}
