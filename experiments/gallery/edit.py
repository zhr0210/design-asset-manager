"""Blender background connector: place a copy on a plane and make a resized derivative."""
import sys
import bpy

source, target = sys.argv[-2:]
image = bpy.data.images.load(source)
bpy.ops.mesh.primitive_plane_add()
plane = bpy.context.object
material = bpy.data.materials.new("MIST")
material.use_nodes = True
nodes = material.node_tree.nodes
tex = nodes.new("ShaderNodeTexImage")
tex.image = image
material.node_tree.links.new(tex.outputs["Color"], nodes.get("Principled BSDF").inputs["Base Color"])
plane.data.materials.append(material)
assert plane.data.materials[0].node_tree.nodes[tex.name].image.size[:] == (400, 500)
image.scale(200, 250)
image.filepath_raw = target
image.file_format = "PNG"
image.save()
