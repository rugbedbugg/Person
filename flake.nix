{
  description = "Person development environment";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
    in
    {
      devShells.${system}.default = pkgs.mkShell {
        # Use the Nix Python. uv cannot run the interpreters it downloads.
        # LD_LIBRARY_PATH lets wheels find libstdc++ and zlib.
        env = {
          UV_PYTHON_DOWNLOADS = "never";
          UV_PROJECT_ENVIRONMENT = ".venv";
          LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath [
            pkgs.stdenv.cc.cc.lib
            pkgs.zlib
          ];
        };

        packages = with pkgs; [
          git
          pkg-config
          gnumake
          ripgrep
          python312
          uv
          nodejs_22
          ruff
        ];
      };
    };
}
